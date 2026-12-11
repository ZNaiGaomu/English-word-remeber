import { memo, useEffect, useMemo, useState } from 'react';
import { Volume2, Play, Square, ArrowRight } from 'lucide-react';
import { tokenizeIpa } from '../engine/phonetics';
import type { PhonemeItem } from '../engine/types';
import {
  cancelSpeechSequence,
  cleanWordForSpeech,
  getSafePhonemeCue,
  speakPhoneme,
  speakSequence,
} from '../utils/speech';

interface Props {
  ipa?: string;
  word: string;
  accent: 'en-US' | 'en-GB';
  speechRate?: number;
  size?: 'compact' | 'large';
  showBlendButton?: boolean;
  onJumpToPhoneme?: (phonemeId: string) => void;
}

export const PhoneticChips = memo(function PhoneticChips({
  ipa,
  word,
  accent,
  speechRate = 0.95,
  size = 'compact',
  showBlendButton = false,
  onJumpToPhoneme,
}: Props) {
  const tokens = useMemo(() => tokenizeIpa(ipa || ''), [ipa]);
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const [selectedPhoneme, setSelectedPhoneme] = useState<PhonemeItem | null>(null);
  const [blending, setBlending] = useState(false);

  // Clean up sequence state when word changes or unmounts
  useEffect(() => {
    setActiveIdx(null);
    setSelectedPhoneme(null);
    setBlending(false);
    return () => {
      if (blending) cancelSpeechSequence();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [word, ipa]);

  if (!ipa || tokens.length === 0) return null;

  const handleClickPhoneme = (idx: number, p: PhonemeItem) => {
    setBlending(false);
    setActiveIdx(idx);
    setSelectedPhoneme(p);
    speakPhoneme(p, accent, 'sound');
    window.setTimeout(() => {
      setActiveIdx((cur) => (cur === idx ? null : cur));
    }, 650);
  };

  const handleBlendPlay = () => {
    if (blending) {
      cancelSpeechSequence();
      setBlending(false);
      setActiveIdx(null);
      return;
    }
    const steps: { text: string; rate?: number; pauseMs?: number; onStart?: () => void }[] = [];
    tokens.forEach((tok, idx) => {
      if (tok.phoneme) {
        const p = tok.phoneme;
        steps.push({
          text: getSafePhonemeCue(p),
          rate: 0.78,
          pauseMs: 90,
          onStart: () => {
            setActiveIdx(idx);
            setSelectedPhoneme(p);
          },
        });
      }
    });
    const cleanFull = cleanWordForSpeech(word, accent);
    if (cleanFull) {
      steps.push({
        text: cleanFull,
        rate: Math.min(0.9, speechRate),
        pauseMs: 80,
        onStart: () => setActiveIdx(-1),
      });
    }
    setBlending(true);
    speakSequence(steps, accent, () => {
      setBlending(false);
      setActiveIdx(null);
    });
  };

  const isLarge = size === 'large';

  return (
    <div className={isLarge ? 'space-y-3' : 'inline-flex flex-wrap items-center gap-0.5'}>
      <div
        className={`flex flex-wrap items-center ${
          isLarge ? 'justify-center gap-1' : 'gap-0.5'
        }`}
      >
        <span className={`font-mono rc-muted select-none ${isLarge ? 'text-base mr-0.5' : 'text-xs'}`}>/</span>
        {tokens.map((tok, idx) => {
          if (tok.kind === 'stress') {
            return (
              <span
                key={idx}
                title={tok.text === 'ˈ' ? '主重音（后接音节重读）' : '次重音'}
                className={`font-mono font-bold text-amber-600 dark:text-amber-400 select-none ${
                  isLarge ? 'text-lg px-0.5' : 'text-xs'
                }`}
              >
                {tok.text}
              </span>
            );
          }
          if (tok.kind === 'space') {
            return (
              <span key={idx} className={isLarge ? 'w-2.5' : 'w-1.5'} />
            );
          }
          const p = tok.phoneme!;
          const isSpeaking = activeIdx === idx || activeIdx === -1;
          const isVowel = tok.kind === 'vowel';
          return (
            <button
              key={idx}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleClickPhoneme(idx, p);
              }}
              title={`点击发声 /${p.symbol}/（${p.nameZh}）· ${p.mouthTip}`}
              className={`font-mono rounded-md transition-colors cursor-pointer select-none ${
                isLarge ? 'px-2 py-1 text-base font-semibold border' : 'px-1 py-0.5 text-xs font-medium'
              } ${
                isSpeaking
                  ? 'bg-amber-500 text-white border-amber-500 ring-1 ring-amber-400'
                  : isVowel
                  ? isLarge
                    ? 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100 dark:bg-rose-950/60 dark:text-rose-200 dark:border-rose-700/70 dark:hover:bg-rose-900/70'
                    : 'text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/70'
                  : isLarge
                  ? 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200/80 dark:bg-slate-800/80 dark:text-slate-100 dark:border-slate-600/80 dark:hover:bg-slate-700/80'
                  : 'text-slate-600 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700/70'
              }`}
            >
              {tok.text}
            </button>
          );
        })}
        <span className={`font-mono rc-muted select-none ${isLarge ? 'text-base ml-0.5' : 'text-xs'}`}>/</span>

        {showBlendButton && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleBlendPlay();
            }}
            className={`ml-2 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
              blending
                ? 'bg-rose-600 text-white border-rose-600'
                : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100 dark:bg-amber-950/70 dark:text-amber-200 dark:border-amber-700/80 dark:hover:bg-amber-900/70'
            }`}
            title="依次逐个音素发声并连读完整单词"
          >
            {blending ? <Square className="w-3 h-3" /> : <Play className="w-3 h-3" />}
            {blending ? '停止拼读' : '逐音素拼读'}
          </button>
        )}
      </div>

      {/* Live phoneme articulation tip bar (shown in large/spotlight mode when user clicks any phoneme) */}
      {isLarge && selectedPhoneme && (
        <div className="rounded-xl rc-subtle border rc-border px-3.5 py-2.5 text-left flex flex-wrap items-center justify-between gap-2 rc-animate-pop">
          <div className="space-y-0.5 min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span
                className={`font-mono text-sm font-bold px-2 py-0.5 rounded-md ${
                  selectedPhoneme.kind === 'vowel'
                    ? 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300'
                    : 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300'
                }`}
              >
                /{selectedPhoneme.symbol}/
              </span>
              <span className="text-xs font-bold">{selectedPhoneme.nameZh}</span>
              <span className="text-[11px] rc-muted">
                {selectedPhoneme.voiced ? '声带振动（浊）' : '声带不振（清）'} · 常见拼写：
                <span className="font-mono">{selectedPhoneme.commonSpellings.join(' / ')}</span>
              </span>
            </div>
            <p className="text-xs rc-muted leading-relaxed">{selectedPhoneme.mouthTip}</p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => speakPhoneme(selectedPhoneme, accent, 'example')}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium rc-card border rc-border hover:border-amber-500 cursor-pointer"
            >
              <Volume2 className="w-3 h-3 text-amber-600" />
              例词 {selectedPhoneme.carrierWord}
            </button>
            {onJumpToPhoneme && (
              <button
                type="button"
                onClick={() => onJumpToPhoneme(selectedPhoneme.id)}
                className="inline-flex items-center gap-0.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-amber-600 text-white hover:bg-amber-700 cursor-pointer"
              >
                去音标库 <ArrowRight className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
});
