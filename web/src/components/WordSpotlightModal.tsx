import { useEffect, useMemo, useState } from 'react';
import {
  X,
  Volume2,
  Star,
  CheckCircle2,
  Copy,
  Check,
  ChevronLeft,
  ChevronRight,
  Sparkles,
  AlertCircle,
  StickyNote,
  GitBranch,
  Clock,
  BookMarked,
} from 'lucide-react';
import type { ExploreNode, MorphemeSegment, SegmentType, SrsRecord, UserSettings, WordEntry, WordFamily } from '../engine/types';
import { getFormationBadge } from '../engine/formationMeta';
import { ExploreTrailBar } from './ExploreTrailBar';
import { MorphemeBlocks } from './MorphemeChip';
import { PhoneticChips } from './PhoneticChips';
import { computeAlignedDiffMask } from './StandaloneStudio';
import { resolveWordIpa } from '../engine/phonetics';
import { cancelSpeechSequence, speakWord } from '../utils/speech';
import { useSwipeNav } from '../utils/useSwipeNav';

interface Props {
  word: WordEntry | null;
  contextWordIds: string[];
  wordsById: Map<string, WordEntry>;
  familiesById: Map<string, WordFamily>;
  srsMap: Record<string, SrsRecord>;
  notesMap: Record<string, string>;
  settings: UserSettings;
  morphemeDrawerOpen: boolean;
  exploreTrail?: ExploreNode[];
  onExploreBack?: () => void;
  onExploreJump?: (index: number) => void;
  onClose: () => void;
  onSelectWord: (wordId: string, nextContextIds?: string[]) => void;
  onCycleWord?: (wordId: string) => void;
  onSelectMorpheme: (morphemeId: string) => void;
  onJumpToPhoneme?: (phonemeId: string) => void;
  onToggleMastered: (wordId: string) => void;
  onToggleStar: (wordId: string) => void;
  onSaveNote: (wordId: string, note: string) => void;
  onExtractToNotebook?: (word: WordEntry) => void;
  onJumpToFamily?: (familyId: string) => void;
}

const SEG_UNDERLINE: Record<SegmentType, string> = {
  prefix: 'text-blue-700 dark:text-blue-300 decoration-blue-400/80',
  root: 'text-amber-700 dark:text-amber-300 decoration-amber-500/90',
  suffix: 'text-emerald-700 dark:text-emerald-300 decoration-emerald-400/80',
  base: 'text-violet-700 dark:text-violet-300 decoration-violet-400/80',
  stem: 'text-stone-600 dark:text-stone-300 decoration-stone-400/70 decoration-dashed',
};

export function alignColoredWordSpans(
  word: string,
  segments: MorphemeSegment[]
): { text: string; type: SegmentType | null }[] | null {
  if (!segments.length) return null;

  // Map canonical display characters (handling optional parenthetical letters like labo(u)r, enrol(l))
  // back to raw indices in `word` so highlights align cleanly even on British/American variant notations.
  const normChars: string[] = [];
  const normToRaw: number[] = [];
  const lowerRaw = word.toLowerCase();
  const keepL = lowerRaw.includes('(l)');
  const keepUe = lowerRaw.includes('(ue)');
  let i = 0;
  while (i < word.length) {
    if (word[i] === '(') {
      const close = word.indexOf(')', i);
      if (close !== -1) {
        const inner = lowerRaw.slice(i + 1, close);
        if ((keepL && inner === 'l') || (keepUe && inner === 'ue')) {
          for (let k = i + 1; k < close; k++) {
            normChars.push(lowerRaw[k]);
            normToRaw.push(k);
          }
        }
        i = close + 1;
        continue;
      }
    }
    if (lowerRaw.slice(i, i + 5) === '/-ise' || lowerRaw.slice(i, i + 5) === '/-ize') {
      break;
    }
    normChars.push(lowerRaw[i]);
    normToRaw.push(i);
    i++;
  }

  const normStr = normChars.join('');
  const charTypes = new Array<SegmentType | null>(word.length).fill(null);
  let cursor = 0;
  for (const seg of segments) {
    const rawSeg = seg.text.replace(/\([^)]*\)/g, '').toLowerCase();
    if (!rawSeg) continue;
    const pos = normStr.indexOf(rawSeg, cursor);
    if (pos === -1 || pos - cursor > 2) {
      return null;
    }
    const rawStart = normToRaw[pos];
    const rawEnd = normToRaw[pos + rawSeg.length - 1];
    for (let r = rawStart; r <= rawEnd; r++) {
      charTypes[r] = seg.type;
    }
    cursor = pos + rawSeg.length;
  }

  const spans: { text: string; type: SegmentType | null }[] = [];
  for (let r = 0; r < word.length; r++) {
    const t = charTypes[r];
    const last = spans[spans.length - 1];
    if (last && last.type === t) last.text += word[r];
    else spans.push({ text: word[r], type: t });
  }
  return spans;
}

function renderColoredWord(word: string, segments: MorphemeSegment[]) {
  const spans = alignColoredWordSpans(word, segments);
  if (!spans) {
    return <span>{word}</span>;
  }
  return (
    <>
      {spans.map((sp, i) =>
        sp.type ? (
          <span key={i} className={`underline decoration-2 underline-offset-4 ${SEG_UNDERLINE[sp.type]}`}>
            {sp.text}
          </span>
        ) : (
          <span key={i}>{sp.text}</span>
        )
      )}
    </>
  );
}

function formatDueHint(rec: SrsRecord | undefined): string {
  if (!rec || rec.status === 'new') return '新词 · 尚未复习';
  const diffMs = rec.dueAt - Date.now();
  const statusLabel = rec.status === 'mastered' ? '已掌握' : '学习中';
  if (diffMs <= 0) return `${statusLabel} · 今日待复习（已复习 ${rec.reps} 次）`;
  const days = Math.max(1, Math.round(diffMs / 86400_000));
  return `${statusLabel} · ${days} 天后巩固（已复习 ${rec.reps} 次）`;
}

export function WordSpotlightModal({
  word,
  contextWordIds,
  wordsById,
  familiesById,
  srsMap,
  notesMap,
  settings,
  morphemeDrawerOpen,
  exploreTrail = [],
  onExploreBack,
  onExploreJump,
  onClose,
  onSelectWord,
  onCycleWord,
  onSelectMorpheme,
  onJumpToPhoneme,
  onToggleMastered,
  onToggleStar,
  onSaveNote,
  onExtractToNotebook,
  onJumpToFamily,
}: Props) {
  const [copied, setCopied] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');

  // Sync draft only when switching words (avoids cursor jump or resetting copied flag on every keystroke)
  useEffect(() => {
    setNoteDraft(word ? notesMap[word.id] || '' : '');
    setCopied(false);
    cancelSpeechSequence();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [word?.id]);

  // Stop ongoing speech when switching words or closing
  useEffect(() => {
    if (!word) return;
    return () => cancelSpeechSequence();
  }, [Boolean(word)]);

  const family = word?.familyId ? familiesById.get(word.familyId) || null : null;

  const navIds = useMemo(() => {
    if (contextWordIds.length > 1) return contextWordIds;
    if (family && family.wordIds.length > 1) return family.wordIds;
    return word ? [word.id] : [];
  }, [contextWordIds, family, word]);

  const curIdx = word ? navIds.indexOf(word.id) : -1;
  const hasPrev = curIdx > 0;
  const hasNext = curIdx >= 0 && curIdx < navIds.length - 1;

  const modalSwipeHandlers = useSwipeNav({
    onSwipeLeft: () => {
      if (hasNext) (onCycleWord || onSelectWord)(navIds[curIdx + 1]);
    },
    onSwipeRight: () => {
      if (hasPrev) (onCycleWord || onSelectWord)(navIds[curIdx - 1]);
    },
    disabled: !word || morphemeDrawerOpen || navIds.length <= 1,
  });

  // Keyboard shortcuts inside Spotlight (paused when MorphemeDrawer is open on top or typing note)
  useEffect(() => {
    if (!word || morphemeDrawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowLeft' && hasPrev) {
        e.preventDefault();
        (onCycleWord || onSelectWord)(navIds[curIdx - 1]);
      } else if (e.key === 'ArrowRight' && hasNext) {
        e.preventDefault();
        (onCycleWord || onSelectWord)(navIds[curIdx + 1]);
      } else if (e.key.toLowerCase() === 'r') {
        speakWord(word.word, settings.accent, settings.speechRate);
      } else if (e.key.toLowerCase() === 'm') {
        onToggleMastered(word.id);
      } else if (e.key.toLowerCase() === 's') {
        onToggleStar(word.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    word,
    morphemeDrawerOpen,
    hasPrev,
    hasNext,
    navIds,
    curIdx,
    settings.accent,
    settings.speechRate,
    onClose,
    onSelectWord,
    onCycleWord,
    onToggleMastered,
    onToggleStar,
  ]);

  if (!word) return null;

  const rec = srsMap[word.id];
  const mastered = rec?.status === 'mastered';
  const starred = Boolean(rec?.starred);
  const formationBadge = getFormationBadge(word);
  const secondaryFamilies = (word.secondaryFamilyIds || [])
    .map((fid) => familiesById.get(fid))
    .filter((f): f is WordFamily => Boolean(f && f.count >= 2));

  const siblings = (family?.wordIds || [])
    .map((id) => wordsById.get(id))
    .filter((w): w is WordEntry => Boolean(w));

  const confusables = word.confusables
    .map((id) => wordsById.get(id))
    .filter((w): w is WordEntry => Boolean(w));

  const handleCopy = () => {
    const ipaStr = word.ipa || resolveWordIpa(word.canonical);
    const head = ipaStr ? `${word.word} /${ipaStr}/ — ${word.definition}` : `${word.word} — ${word.definition}`;
    const text = word.formula ? `${head}\n构词：${word.formula}\n演进：${word.bridge}` : head;
    navigator.clipboard?.writeText(text).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1600);
      },
      () => {}
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${word.word} 精讲卡片`}
      className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-3 sm:p-5 overflow-y-auto overscroll-contain"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rc-card rounded-3xl shadow-2xl overflow-hidden my-auto rc-animate-pop"
        onClick={(e) => e.stopPropagation()}
        {...modalSwipeHandlers}
      >
        {onExploreBack && onExploreJump && (
          <ExploreTrailBar trail={exploreTrail} onBack={onExploreBack} onJumpToIndex={onExploreJump} />
        )}
        {/* Top bar */}
        <div className="px-5 py-3.5 border-b rc-border flex items-center justify-between gap-3 rc-subtle">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${formationBadge.badgeCls}`}
              title={formationBadge.hint}
            >
              {formationBadge.label}
            </span>
            {navIds.length > 1 && curIdx >= 0 && (
              <span className="text-xs rc-muted font-mono tabular-nums">
                {curIdx + 1} / {navIds.length}
              </span>
            )}
            <span className="hidden sm:inline-flex items-center gap-1 text-[11px] rc-muted truncate">
              <Clock className="w-3 h-3 shrink-0" />
              {formatDueHint(rec)}
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {navIds.length > 1 && (
              <>
                <button
                  type="button"
                  disabled={!hasPrev}
                  onClick={() => hasPrev && (onCycleWord || onSelectWord)(navIds[curIdx - 1])}
                  className="p-1.5 rounded-lg rc-card border rc-border hover:border-amber-500 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                  title="上一个词 (←)"
                  aria-label="上一个词"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={!hasNext}
                  onClick={() => hasNext && (onCycleWord || onSelectWord)(navIds[curIdx + 1])}
                  className="p-1.5 rounded-lg rc-card border rc-border hover:border-amber-500 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                  title="下一个词 (→)"
                  aria-label="下一个词"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 ml-1 cursor-pointer"
              aria-label="关闭放大卡片"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="p-5 sm:p-6 space-y-5 max-h-[82vh] overflow-y-auto rc-scroll-pane">
          {/* Giant Word Spotlight */}
          <div className="text-center space-y-3 py-1">
            <h2 className="font-word text-4xl sm:text-5xl font-bold tracking-tight break-words">
              {renderColoredWord(word.word, word.segments)}
            </h2>

            {/* Interactive Click-to-Pronounce IPA Breakdown + Blending */}
            <PhoneticChips
              ipa={word.ipa || resolveWordIpa(word.canonical)}
              word={word.word}
              accent={settings.accent}
              speechRate={settings.speechRate}
              size="large"
              showBlendButton
              onJumpToPhoneme={onJumpToPhoneme}
            />

            {/* Pronunciation + Quick Actions */}
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => speakWord(word.word, 'en-US', settings.speechRate)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium rc-subtle border rc-border hover:border-amber-500 cursor-pointer"
                title="美式发音 (R)"
              >
                <Volume2 className="w-3.5 h-3.5 text-amber-600" />
                美音
              </button>
              <button
                type="button"
                onClick={() => speakWord(word.word, 'en-GB', settings.speechRate)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium rc-subtle border rc-border hover:border-amber-500 cursor-pointer"
                title="英式发音"
              >
                <Volume2 className="w-3.5 h-3.5 text-blue-600" />
                英音
              </button>
              <button
                type="button"
                onClick={() => speakWord(word.word, settings.accent, 0.7)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium rc-subtle border rc-border hover:border-amber-500 cursor-pointer"
                title="0.7x 慢速清晰跟读"
              >
                慢读 0.7x
              </button>
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium rc-subtle border rc-border hover:border-amber-500 cursor-pointer"
                title="复制单词与拆解公式"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? '已复制' : '复制'}
              </button>
            </div>
          </div>

          {/* Definition Box */}
          <div className="rounded-2xl rc-subtle border rc-border p-4 text-center">
            <p className="text-base sm:text-lg font-semibold leading-relaxed">{word.definition}</p>
          </div>

          {/* Morpheme Breakdown & Semantic Evolution */}
          {word.segments.length > 0 && (
            <div
              className={`rounded-2xl border p-4 space-y-3 ${
                formationBadge.type === 'partial_affix'
                  ? 'bg-teal-50/70 dark:bg-teal-950/25 border-teal-200/80 dark:border-teal-800/60'
                  : 'bg-amber-50/70 dark:bg-amber-950/25 border-amber-200/80 dark:border-amber-800/60'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span
                  className={`text-xs font-bold flex items-center gap-1.5 ${
                    formationBadge.type === 'partial_affix'
                      ? 'text-teal-900 dark:text-teal-300'
                      : 'text-amber-900 dark:text-amber-300'
                  }`}
                >
                  <Sparkles
                    className={`w-3.5 h-3.5 ${
                      formationBadge.type === 'partial_affix' ? 'text-teal-600 dark:text-teal-400' : 'text-amber-600'
                    }`}
                  />
                  {formationBadge.type === 'partial_affix'
                    ? '局部词缀特征提示（点击彩色前后缀可查精讲，灰色词干整体记）'
                    : formationBadge.type === 'affix_word'
                      ? '词缀 + 独立单词派生（点击词素或带 ↗ 的基础词可跳转精讲）'
                      : formationBadge.type === 'multi_root'
                        ? '双词根复合拆解（点击任一词根查同族词）'
                        : '构词拆解与词义演进（点击任意词素查精讲）'}
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  {family && family.count >= 2 && onJumpToFamily && (
                    <button
                      type="button"
                      onClick={() => onJumpToFamily(family.id)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-400 hover:underline cursor-pointer"
                    >
                      <GitBranch className="w-3.5 h-3.5" />
                      进主词族 ({family.count})
                    </button>
                  )}
                  {secondaryFamilies.map((sf) =>
                    onJumpToFamily ? (
                      <button
                        key={sf.id}
                        type="button"
                        onClick={() => onJumpToFamily(sf.id)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-orange-700 dark:text-orange-400 hover:underline cursor-pointer"
                      >
                        <GitBranch className="w-3.5 h-3.5" />
                        副词根「{sf.title}」({sf.count})
                      </button>
                    ) : null
                  )}
                </div>
              </div>
              <MorphemeBlocks
                segments={word.segments}
                onSelectMorpheme={onSelectMorpheme}
                onSelectBaseWord={(wid) => onSelectWord(wid)}
                existingWordIds={wordsById}
              />
              {word.bridge && (
                <p
                  className={`text-sm leading-relaxed pt-2 border-t ${
                    formationBadge.type === 'partial_affix'
                      ? 'text-teal-950 dark:text-teal-200 border-teal-200/70 dark:border-teal-800/50'
                      : 'text-amber-950 dark:text-amber-200 border-amber-200/70 dark:border-amber-800/50'
                  }`}
                >
                  {word.bridge}
                </p>
              )}
            </div>
          )}

          {/* Same-Family Sibling Strip */}
          {siblings.length > 1 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold rc-muted flex items-center justify-between">
                <span>
                  同族兄弟词 · <span className="font-mono text-current">{family?.title}</span>（{siblings.length} 词，点击直接切换）
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {siblings.map((sib) => {
                  const isCurrent = sib.id === word.id;
                  const sibMastered = srsMap[sib.id]?.status === 'mastered';
                  return (
                    <button
                      key={sib.id}
                      type="button"
                      onClick={() => onSelectWord(sib.id, family?.wordIds)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-mono border transition-colors cursor-pointer ${
                        isCurrent
                          ? 'bg-amber-600 text-white border-amber-600 font-bold shadow-sm'
                          : 'rc-subtle rc-border hover:border-amber-500'
                      }`}
                      title={sib.definition}
                    >
                      {sibMastered && !isCurrent && (
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                      )}
                      <span>{sib.word}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Confusable Lookalikes */}
          {confusables.length > 0 && (
            <div className="rounded-2xl bg-rose-50/60 dark:bg-rose-950/20 border border-rose-200/80 dark:border-rose-900/60 p-4 space-y-2.5">
              <div className="text-xs font-bold text-rose-700 dark:text-rose-300 flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5" />
                易混形近词预警（点击对比查看）
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {confusables.map((cw) => {
                  const mask = computeAlignedDiffMask(cw.word, word.word);
                  return (
                    <button
                      key={cw.id}
                      type="button"
                      onClick={() => onSelectWord(cw.id, [word.id, ...confusables.map((x) => x.id)])}
                      className="text-left p-2.5 rounded-xl rc-card border rc-border hover:border-rose-400 transition-colors cursor-pointer"
                    >
                      <div className="font-word font-bold text-base">
                        {cw.word.split('').map((ch, idx) => (
                          <span
                            key={idx}
                            className={mask[idx] ? 'text-rose-600 dark:text-rose-400 underline decoration-rose-400/70' : ''}
                          >
                            {ch}
                          </span>
                        ))}
                      </div>
                      <p className="text-xs rc-muted truncate mt-0.5">{cw.definition}</p>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Personal Mnemonic Note */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-semibold rc-muted flex items-center gap-1.5">
                <StickyNote className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                我的助记笔记 / 例句（自动同步至笔记本）
              </label>
              {onExtractToNotebook && (
                <button
                  type="button"
                  onClick={() => onExtractToNotebook(word)}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-400 hover:underline cursor-pointer"
                >
                  <BookMarked className="w-3 h-3" /> 摘录到专题笔记本 →
                </button>
              )}
            </div>
            <textarea
              value={noteDraft}
              onChange={(e) => {
                setNoteDraft(e.target.value);
                onSaveNote(word.id, e.target.value);
              }}
              rows={2}
              placeholder="写下你的联想画面、真题搭配或易错提醒..."
              className="w-full px-3 py-2 text-xs rounded-xl rc-subtle border rc-border focus:outline-none focus:border-amber-500 resize-none leading-relaxed"
            />
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 border-t rc-border rc-subtle flex flex-wrap items-center justify-between gap-3">
          <span className="hidden sm:inline text-[11px] rc-muted">
            快捷键：{exploreTrail.length > 1 ? 'Backspace 返回上一步 · ' : ''}←/→ 切换 · R 朗读 · M 记会 · S 收藏 · Esc 关闭
          </span>
          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={() => onToggleStar(word.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                starred
                  ? 'bg-amber-50 text-amber-700 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-700'
                  : 'rc-card rc-border rc-muted hover:text-current'
              }`}
            >
              <Star className="w-3.5 h-3.5" fill={starred ? 'currentColor' : 'none'} />
              {starred ? '已收藏' : '收藏'}
            </button>
            <button
              type="button"
              onClick={() => onToggleMastered(word.id)}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                mastered
                  ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                  : 'bg-stone-900 text-white dark:bg-amber-600 hover:opacity-90'
              }`}
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {mastered ? '已掌握' : '一键记会'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
