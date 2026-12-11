import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookMarked,
  Plus,
  Pin,
  Trash2,
  Search,
  Sparkles,
  Download,
  Volume2,
  Maximize2,
  Star,
  CheckCircle2,
  AlertTriangle,
  PenTool,
  Eye,
  Edit3,
  Shuffle,
  GraduationCap,
  Link2,
  FileText,
  X,
  ArrowRight,
  CalendarCheck2,
  Copy,
  Check,
} from 'lucide-react';
import type {
  ActivityLog,
  AnalyzedBook,
  NotebookCategory,
  NotebookEntry,
  PracticeScope,
  SrsRecord,
  UserSettings,
  WordEntry,
} from '../engine/types';
import { PHONEME_BY_SYMBOL, resolveWordIpa } from '../engine/phonetics';
import { buildNotebookMarkdownExport, getLocalDateKey } from '../store/storage';
import { PhoneticChips } from './PhoneticChips';
import { speakPhoneme, speakSentence, speakWord } from '../utils/speech';

interface Props {
  book: AnalyzedBook;
  wordsById: Map<string, WordEntry>;
  srsMap: Record<string, SrsRecord>;
  notesMap: Record<string, string>;
  journalNotes: NotebookEntry[];
  activityLog: ActivityLog;
  settings: UserSettings;
  initialJournalId?: string | null;
  onClearInitialJournal?: () => void;
  onSaveJournalNotes: (next: NotebookEntry[]) => void;
  onSaveWordNote: (wordId: string, note: string) => void;
  onToggleMastered: (wordId: string) => void;
  onToggleStar: (wordId: string) => void;
  onSelectWord: (wordId: string, contextWordIds?: string[]) => void;
  onJumpToPhoneme: (phonemeId: string) => void;
  onStartPractice: (scope: PracticeScope) => void;
}

type NotebookSubTab = 'journal' | 'word_notes' | 'mistakes' | 'weave';

const CATEGORY_META: Record<NotebookCategory, { label: string; badgeCls: string }> = {
  root_law: {
    label: '词根规律',
    badgeCls:
      'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/70 dark:text-amber-200 dark:border-amber-700/70',
  },
  confusable: {
    label: '易混辨析',
    badgeCls:
      'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/70 dark:text-rose-200 dark:border-rose-700/70',
  },
  sentence: {
    label: '真题/造句',
    badgeCls:
      'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/70 dark:text-emerald-200 dark:border-emerald-700/70',
  },
  phonetics: {
    label: '发音纠错',
    badgeCls:
      'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/70 dark:text-sky-200 dark:border-sky-700/70',
  },
  review: {
    label: '每日复盘',
    badgeCls:
      'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/70 dark:text-violet-200 dark:border-violet-700/70',
  },
  general: {
    label: '随手记',
    badgeCls:
      'bg-stone-100 text-stone-700 border-stone-200 dark:bg-slate-800/80 dark:text-slate-200 dark:border-slate-700',
  },
};

const NOTE_TEMPLATES: { label: string; category: NotebookCategory; title: string; content: string }[] = [
  {
    label: '词根对比模板',
    category: 'root_law',
    title: '同源词根推导笔记',
    content:
      '## 核心词根与原始意象\n- 词根：\n- 核心含义：\n\n## 前缀方向变化对比\n- [[respect]] ：向回看 → 尊敬\n- 延伸记忆：\n\n## 一句话串联口诀\n> ',
  },
  {
    label: '易混词辨析',
    category: 'confusable',
    title: '高频易混词对比辨析',
    content:
      '## 形近 / 义近词组\n- 词 A：\n- 词 B：\n\n## 关键区分锚点\n- 拼写差异：\n- 语境搭配：\n\n## 避坑提醒\n> ',
  },
  {
    label: '真题例句摘抄',
    category: 'sentence',
    title: '真题长难句生词摘抄',
    content:
      '## 原句摘抄\n> \n\n## 核心生词与搭配\n- \n\n## 翻译与句式要点\n- ',
  },
  {
    label: '错词复盘卡',
    category: 'review',
    title: '高频遗忘词复盘清单',
    content:
      '## 为什么总忘？\n- 原因（词形混淆 / 熟词僻义 / 发音记错）：\n\n## 强化记忆钩子\n- \n\n## 下次复习检查点\n- ',
  },
];

function extractReferencedWords(content: string, wordsByCanonical: Map<string, WordEntry>): WordEntry[] {
  const out: WordEntry[] = [];
  const seen = new Set<string>();
  const re = /\[\[([^\]]+)\]\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null) {
    const key = m[1].trim().toLowerCase();
    const w = wordsByCanonical.get(key);
    if (w && !seen.has(w.id)) {
      seen.add(w.id);
      out.push(w);
    }
  }
  return out;
}

function extractReferencedPhonemes(content: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const re = /\/([^/\s]{1,4})\//g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null) {
    const sym = m[1].trim();
    const p = PHONEME_BY_SYMBOL.get(sym);
    if (p && !seen.has(p.id)) {
      seen.add(p.id);
      out.push(p.symbol);
    }
  }
  return out;
}

function wordMatchedInText(word: WordEntry, text: string): boolean {
  const clean = text.toLowerCase();
  const base = word.canonical.toLowerCase().replace(/[^a-z-]/g, '');
  if (!base || base.length < 2) return false;
  const escaped = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Match exact word or common inflections (s, es, ed, ing, d, ly)
  const stem = base.endsWith('e') && base.length > 3 ? base.slice(0, -1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : escaped;
  const re = new RegExp(`\\b(${escaped}(?:s|es|ed|ing|d|er|est|ly)?|${stem}(?:ing|ed|es|er))\\b`, 'i');
  return re.test(clean);
}

function formatShortTime(ts: number): string {
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}`;
}

export function NotebookStudio({
  book,
  wordsById,
  srsMap,
  notesMap,
  journalNotes,
  activityLog,
  settings,
  initialJournalId,
  onClearInitialJournal,
  onSaveJournalNotes,
  onSaveWordNote,
  onToggleMastered,
  onToggleStar,
  onSelectWord,
  onJumpToPhoneme,
  onStartPractice,
}: Props) {
  const [subTab, setSubTab] = useState<NotebookSubTab>('journal');
  const [selectedJournalId, setSelectedJournalId] = useState<string | null>(journalNotes[0]?.id || null);
  const [journalQuery, setJournalQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<NotebookCategory | 'all'>('all');
  const [previewMode, setPreviewMode] = useState(false);
  const [insertQuery, setInsertQuery] = useState('');
  const [wordNoteQuery, setWordNoteQuery] = useState('');
  const [wordNoteFilter, setWordNoteFilter] = useState<'all' | 'unmastered' | 'starred'>('all');
  const [addWordNoteQuery, setAddWordNoteQuery] = useState('');
  const [mistakeFilter, setMistakeFilter] = useState<'all' | 'lapsed' | 'starred' | 'due'>('all');

  // Weave Story Workshop state
  const [weaveWordIds, setWeaveWordIds] = useState<string[]>([]);
  const [weaveText, setWeaveText] = useState('');
  const [weavePickQuery, setWeavePickQuery] = useState('');
  const [weaveSavedTip, setWeaveSavedTip] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [copiedNote, setCopiedNote] = useState(false);

  const editorRef = useRef<HTMLTextAreaElement>(null);

  const wordsByCanonical = useMemo(() => {
    const map = new Map<string, WordEntry>();
    for (const w of book.words) {
      if (!map.has(w.canonical.toLowerCase())) map.set(w.canonical.toLowerCase(), w);
      if (!map.has(w.word.toLowerCase())) map.set(w.word.toLowerCase(), w);
    }
    return map;
  }, [book.words]);

  // Honor external jump to a specific journal note (e.g. from Ctrl+K)
  useEffect(() => {
    if (initialJournalId) {
      setSubTab('journal');
      setSelectedJournalId(initialJournalId);
      onClearInitialJournal?.();
    }
  }, [initialJournalId, onClearInitialJournal]);

  // Keep selectedJournalId valid when journal list changes
  useEffect(() => {
    setConfirmDeleteId(null);
    setCopiedNote(false);
    if (journalNotes.length === 0) {
      setSelectedJournalId(null);
    } else if (!selectedJournalId || !journalNotes.some((n) => n.id === selectedJournalId)) {
      setSelectedJournalId(journalNotes[0].id);
    }
  }, [journalNotes, selectedJournalId]);

  useEffect(() => {
    if (!confirmDeleteId) return;
    const t = window.setTimeout(() => setConfirmDeleteId(null), 3500);
    return () => window.clearTimeout(t);
  }, [confirmDeleteId]);

  const sortedJournal = useMemo(() => {
    const q = journalQuery.trim().toLowerCase();
    return [...journalNotes]
      .filter((n) => {
        if (categoryFilter !== 'all' && n.category !== categoryFilter) return false;
        if (!q) return true;
        return n.title.toLowerCase().includes(q) || n.content.toLowerCase().includes(q);
      })
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);
  }, [journalNotes, journalQuery, categoryFilter]);

  const activeNote = useMemo(
    () => journalNotes.find((n) => n.id === selectedJournalId) || null,
    [journalNotes, selectedJournalId]
  );

  // Word notes aggregation
  const notedWords = useMemo(() => {
    const q = wordNoteQuery.trim().toLowerCase();
    const list: { word: WordEntry; note: string; rec?: SrsRecord }[] = [];
    for (const [id, note] of Object.entries(notesMap)) {
      const w = wordsById.get(id);
      if (!w || !note.trim()) continue;
      const rec = srsMap[id];
      if (wordNoteFilter === 'unmastered' && rec?.status === 'mastered') continue;
      if (wordNoteFilter === 'starred' && !rec?.starred) continue;
      if (
        q &&
        !w.word.toLowerCase().includes(q) &&
        !w.definition.toLowerCase().includes(q) &&
        !note.toLowerCase().includes(q)
      ) {
        continue;
      }
      list.push({ word: w, note, rec });
    }
    return list.sort((a, b) => (b.rec?.lapses || 0) - (a.rec?.lapses || 0) || a.word.canonical.localeCompare(b.word.canonical));
  }, [notesMap, wordsById, srsMap, wordNoteQuery, wordNoteFilter]);

  // Mistakes / Hard words aggregation
  const hardWords = useMemo(() => {
    const now = Date.now();
    return book.words
      .map((w) => ({ word: w, rec: srsMap[w.id] }))
      .filter(({ rec }) => {
        if (!rec) return false;
        const isLapsed = rec.lapses > 0;
        const isStarred = Boolean(rec.starred);
        const isDue = rec.dueAt <= now;
        if (mistakeFilter === 'lapsed') return isLapsed;
        if (mistakeFilter === 'starred') return isStarred;
        if (mistakeFilter === 'due') return isDue;
        return isLapsed || isStarred || (rec.status === 'learning' && isDue);
      })
      .sort(
        (a, b) =>
          (b.rec?.lapses || 0) - (a.rec?.lapses || 0) ||
          Number(Boolean(b.rec?.starred)) - Number(Boolean(a.rec?.starred)) ||
          (a.rec?.dueAt || 0) - (b.rec?.dueAt || 0)
      );
  }, [book.words, srsMap, mistakeFilter]);

  const totalLapsedCount = useMemo(
    () => book.words.filter((w) => (srsMap[w.id]?.lapses || 0) > 0).length,
    [book.words, srsMap]
  );

  // Auto-seed Weave workshop with 5 smart words if empty
  useEffect(() => {
    if (subTab === 'weave' && weaveWordIds.length === 0 && book.words.length > 0) {
      const smart = hardWords.slice(0, 5).map((x) => x.word.id);
      if (smart.length >= 3) {
        setWeaveWordIds(smart);
      } else {
        const pool = [...book.words].slice(0, 5).map((w) => w.id);
        setWeaveWordIds(pool);
      }
    }
  }, [subTab, weaveWordIds.length, book.words, hardWords]);

  const insertSuggestions = useMemo(() => {
    const q = insertQuery.trim().toLowerCase();
    if (!q) return [];
    return book.words
      .filter((w) => w.canonical.includes(q) || w.word.toLowerCase().includes(q) || w.definition.toLowerCase().includes(q))
      .slice(0, 6);
  }, [book.words, insertQuery]);

  const addWordNoteSuggestions = useMemo(() => {
    const q = addWordNoteQuery.trim().toLowerCase();
    if (!q) return [];
    return book.words
      .filter((w) => !notesMap[w.id] && (w.canonical.includes(q) || w.definition.toLowerCase().includes(q)))
      .slice(0, 5);
  }, [book.words, notesMap, addWordNoteQuery]);

  const weavePickSuggestions = useMemo(() => {
    const q = weavePickQuery.trim().toLowerCase();
    if (!q) return [];
    return book.words
      .filter((w) => !weaveWordIds.includes(w.id) && (w.canonical.includes(q) || w.definition.toLowerCase().includes(q)))
      .slice(0, 6);
  }, [book.words, weaveWordIds, weavePickQuery]);

  const createNote = (tpl?: { title: string; content: string; category: NotebookCategory; linkedWordIds?: string[] }) => {
    const now = Date.now();
    const entry: NotebookEntry = {
      id: `nb_${now}_${Math.random().toString(36).slice(2, 6)}`,
      title: tpl?.title || '未命名学习笔记',
      content: tpl?.content || '',
      category: tpl?.category || 'general',
      pinned: false,
      linkedWordIds: tpl?.linkedWordIds || [],
      createdAt: now,
      updatedAt: now,
    };
    onSaveJournalNotes([entry, ...journalNotes]);
    setSelectedJournalId(entry.id);
    setSubTab('journal');
    setPreviewMode(false);
  };

  const updateActiveNote = (patch: Partial<NotebookEntry>) => {
    if (!activeNote) return;
    const next = journalNotes.map((n) =>
      n.id === activeNote.id ? { ...n, ...patch, updatedAt: Date.now() } : n
    );
    onSaveJournalNotes(next);
  };

  const deleteNote = (id: string) => {
    const next = journalNotes.filter((n) => n.id !== id);
    onSaveJournalNotes(next);
    if (selectedJournalId === id) setSelectedJournalId(next[0]?.id || null);
  };

  const insertWordIntoActiveNote = (w: WordEntry) => {
    if (!activeNote) return;
    const token = `[[${w.word}]]`;
    const ta = editorRef.current;
    let nextContent = activeNote.content;
    if (ta && !previewMode) {
      const start = ta.selectionStart ?? nextContent.length;
      const end = ta.selectionEnd ?? nextContent.length;
      nextContent = nextContent.slice(0, start) + token + nextContent.slice(end);
    } else {
      nextContent = nextContent ? `${nextContent}\n- ${token}：${w.definition}` : `- ${token}：${w.definition}`;
    }
    const nextLinked = activeNote.linkedWordIds.includes(w.id)
      ? activeNote.linkedWordIds
      : [...activeNote.linkedWordIds, w.id];
    updateActiveNote({ content: nextContent, linkedWordIds: nextLinked });
    setInsertQuery('');
  };

  const handleGenerateDailyReview = () => {
    const today = getLocalDateKey();
    const todayStat = activityLog[today] || { reviewed: 0, mastered: 0 };
    const topHard = hardWords.slice(0, 8);
    const lines = [
      `## 📊 今日学习快照（${today}）`,
      `- 今日复习：${todayStat.reviewed} 次 · 新掌握：${todayStat.mastered} 词`,
      `- 累计专题笔记：${journalNotes.length + 1} 篇 · 单词助记：${Object.keys(notesMap).length} 词`,
      '',
      '## 🔥 重点顽固 / 标星词复盘',
      ...(topHard.length > 0
        ? topHard.map(
            ({ word, rec }) =>
              `- [[${word.word}]]（${rec?.lapses ? `忘过${rec.lapses}次` : '已标星'}）：${word.definition}`
          )
        : ['- 暂无高危错词，保持节奏继续推进新词族！']),
      '',
      '## 💡 今日最大收获与明日计划',
      '- 今日攻克的核心词根/音标：',
      '- 明日优先刷题目标：',
    ];
    createNote({
      title: `${today} 学习复盘手账`,
      category: 'review',
      content: lines.join('\n'),
      linkedWordIds: topHard.map((x) => x.word.id),
    });
  };

  const handleExportMarkdown = () => {
    const md = buildNotebookMarkdownExport(book.meta.bookName, journalNotes, notesMap, wordsById, srsMap);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${book.meta.bookName}_学习笔记本_${getLocalDateKey()}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  const handlePackMistakesToNote = () => {
    const top = hardWords.slice(0, 12);
    if (top.length === 0) return;
    const today = getLocalDateKey();
    const content = [
      `## 顽固错词集中攻坚清单（${today}）`,
      '',
      ...top.map(({ word, rec }) => {
        const note = notesMap[word.id] ? ` — 助记：${notesMap[word.id]}` : '';
        return `- [[${word.word}]] \`/${word.ipa || resolveWordIpa(word.canonical)}/\`（${
          rec?.lapses ? `忘过 ${rec.lapses} 次` : '标星'
        }）：${word.definition}${note}`;
      }),
      '',
      '## 易错规律总结',
      '> ',
    ].join('\n');
    createNote({
      title: `错词攻坚清单 · ${today}`,
      category: 'review',
      content,
      linkedWordIds: top.map((x) => x.word.id),
    });
  };

  const handlePickSmartWeaveWords = (randomAll: boolean) => {
    const pool = randomAll
      ? book.words
      : hardWords.length >= 5
      ? hardWords.map((x) => x.word)
      : book.words.filter((w) => srsMap[w.id]?.status !== 'mastered');
    const source = pool.length >= 5 ? pool : book.words;
    const shuffled = [...source].sort(() => Math.random() - 0.5).slice(0, 5);
    setWeaveWordIds(shuffled.map((w) => w.id));
    setWeaveSavedTip(false);
  };

  const weaveWords = useMemo(
    () => weaveWordIds.map((id) => wordsById.get(id)).filter((w): w is WordEntry => Boolean(w)),
    [weaveWordIds, wordsById]
  );

  const weaveMatchedCount = useMemo(
    () => weaveWords.filter((w) => wordMatchedInText(w, weaveText)).length,
    [weaveWords, weaveText]
  );

  const handleSaveWeaveAsNote = () => {
    if (!weaveText.trim() || weaveWords.length === 0) return;
    const today = getLocalDateKey();
    const content = [
      `## 🎯 串联目标词（已融入 ${weaveMatchedCount} / ${weaveWords.length} 词）`,
      ...weaveWords.map((w) => `- [[${w.word}]]：${w.definition}`),
      '',
      '## ✍️ 我的英文串联微段落',
      `> ${weaveText.trim().replace(/\n/g, '\n> ')}`,
    ].join('\n');
    createNote({
      title: `串联造句 · ${weaveWords.slice(0, 3).map((w) => w.canonical).join(' / ')} (${today})`,
      category: 'sentence',
      content,
      linkedWordIds: weaveWords.map((w) => w.id),
    });
    setWeaveSavedTip(true);
  };

  // Resolved interactive links for the currently active journal note
  const activeLinkedWords = useMemo(() => {
    if (!activeNote) return [];
    const byId = new Map<string, WordEntry>();
    for (const id of activeNote.linkedWordIds) {
      const w = wordsById.get(id);
      if (w) byId.set(w.id, w);
    }
    for (const w of extractReferencedWords(activeNote.content, wordsByCanonical)) {
      byId.set(w.id, w);
    }
    return Array.from(byId.values());
  }, [activeNote, wordsById, wordsByCanonical]);

  const activeLinkedPhonemes = useMemo(
    () => (activeNote ? extractReferencedPhonemes(activeNote.content) : []),
    [activeNote]
  );

  const renderInteractivePreviewLine = (line: string, lineIdx: number) => {
    const renderParts = (source: string) =>
      source.split(/(\[\[[^\]]+\]\])/g).map((part, i) => {
        const m = part.match(/^\[\[([^\]]+)\]\]$/);
        if (m) {
          const w = wordsByCanonical.get(m[1].trim().toLowerCase());
          if (w) {
            return (
              <button
                key={i}
                type="button"
                onClick={() => onSelectWord(w.id)}
                className="inline-flex items-center gap-1 mx-0.5 px-2 py-0.5 rounded-md font-word font-bold text-xs bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 dark:bg-amber-950/70 dark:text-amber-200 dark:border-amber-700/70 dark:hover:bg-amber-900/70 cursor-pointer align-baseline"
                title={`${w.definition} · 点击打开词卡放大镜`}
              >
                {w.word}
              </button>
            );
          }
          return (
            <span key={i} className="font-mono text-amber-600 dark:text-amber-400">
              {m[1]}
            </span>
          );
        }
        return <span key={i}>{part}</span>;
      });

    if (line.startsWith('## ')) {
      return (
        <h3 key={lineIdx} className="text-base font-bold pt-2 pb-1 border-b rc-border text-amber-700 dark:text-amber-300">
          {line.slice(3)}
        </h3>
      );
    }
    if (line.startsWith('# ')) {
      return (
        <h2 key={lineIdx} className="text-lg font-bold pt-2">
          {line.slice(2)}
        </h2>
      );
    }
    if (line.startsWith('> ')) {
      return (
        <blockquote
          key={lineIdx}
          className="pl-3 py-1.5 border-l-2 border-amber-500 rc-subtle rounded-r-lg text-sm leading-relaxed"
        >
          {renderParts(line.slice(2))}
        </blockquote>
      );
    }
    if (line.startsWith('- ')) {
      return (
        <div key={lineIdx} className="flex items-start gap-2 text-sm leading-relaxed pl-1">
          <span className="mt-2 w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
          <div className="flex-1">{renderParts(line.slice(2))}</div>
        </div>
      );
    }
    if (!line.trim()) {
      return <div key={lineIdx} className="h-2" />;
    }
    return (
      <p key={lineIdx} className="text-sm leading-relaxed">
        {renderParts(line)}
      </p>
    );
  };

  return (
    <div className="space-y-5">
      {/* Header & 4-mode navigation */}
      <div className="rc-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2">
              <BookMarked className="w-5 h-5 text-amber-600 dark:text-amber-400" />
              <h1 className="text-xl font-bold tracking-tight">学习笔记本 · 知识沉淀与薄弱词联动中心</h1>
            </div>
            <p className="text-xs rc-muted">
              记专题笔记支持 <code className="px-1 py-0.5 rounded rc-subtle font-mono">[[单词]]</code> 双向词卡跳转；自动同步全站单词助记与 SRS 顽固错词，支持串联造句朗读与 Markdown 讲义导出。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleGenerateDailyReview}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-violet-50 text-violet-700 border border-violet-200 hover:bg-violet-100 dark:bg-violet-950/70 dark:text-violet-200 dark:border-violet-700/80 dark:hover:bg-violet-900/70 transition-colors cursor-pointer"
            >
              <CalendarCheck2 className="w-3.5 h-3.5" />
              生成今日复盘
            </button>
            <button
              type="button"
              onClick={handleExportMarkdown}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold rc-subtle border rc-border hover:border-amber-500 transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              导出 Markdown 讲义
            </button>
          </div>
        </div>

        {/* 4 sub-tabs */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {([
            ['journal', '专题笔记本', journalNotes.length, FileText],
            ['word_notes', '单词助记汇总', Object.keys(notesMap).length, BookMarked],
            ['mistakes', '错词 / 顽固本', hardWords.length, AlertTriangle],
            ['weave', '串联造句工坊', weaveWords.length > 0 ? weaveWords.length : null, PenTool],
          ] as [NotebookSubTab, string, number | null, typeof FileText][]).map(([key, label, count, Icon]) => (
            <button
              key={key}
              type="button"
              onClick={() => setSubTab(key)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                subTab === key
                  ? 'bg-amber-600 text-white shadow-sm'
                  : 'rc-subtle border rc-border rc-muted hover:border-amber-500 hover:text-current'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{label}</span>
              {count !== null && (
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] tabular-nums ${
                    subTab === key ? 'bg-white/20 text-white' : 'bg-black/5 dark:bg-white/10'
                  }`}
                >
                  {count}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* SubTab 1: Free-form Study Journal with [[word]] bidirectional links */}
      {subTab === 'journal' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left sidebar list */}
          <div className="lg:col-span-4 rc-card rounded-2xl p-4 space-y-3">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 rc-muted absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={journalQuery}
                  onChange={(e) => setJournalQuery(e.target.value)}
                  placeholder="搜索笔记标题或正文..."
                  className="w-full pl-8 pr-3 py-2 rounded-xl rc-subtle border rc-border text-xs focus:outline-none focus:border-amber-500"
                />
              </div>
              <button
                type="button"
                onClick={() => createNote()}
                className="inline-flex items-center gap-1 px-3 py-2 rounded-xl text-xs font-semibold bg-amber-600 text-white hover:bg-amber-700 transition-colors cursor-pointer shrink-0"
              >
                <Plus className="w-3.5 h-3.5" /> 新建
              </button>
            </div>

            {/* Category filter chips */}
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setCategoryFilter('all')}
                className={`px-2 py-0.5 rounded-md text-[11px] font-medium cursor-pointer ${
                  categoryFilter === 'all' ? 'bg-amber-600 text-white' : 'rc-subtle rc-muted hover:text-current'
                }`}
              >
                全部
              </button>
              {(Object.keys(CATEGORY_META) as NotebookCategory[]).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`px-2 py-0.5 rounded-md text-[11px] font-medium cursor-pointer ${
                    categoryFilter === cat ? 'bg-amber-600 text-white' : 'rc-subtle rc-muted hover:text-current'
                  }`}
                >
                  {CATEGORY_META[cat].label}
                </button>
              ))}
            </div>

            {/* Note list */}
            {sortedJournal.length === 0 ? (
              <div className="rounded-xl rc-subtle border rc-border p-5 text-center space-y-3">
                <p className="text-xs rc-muted leading-relaxed">
                  {journalNotes.length === 0
                    ? '还没有专题笔记，点击下方模板 1 秒开启你的词源笔记手账！'
                    : '没有匹配的笔记，试试切换分类或清空关键词。'}
                </p>
                {journalNotes.length === 0 && (
                  <div className="flex flex-wrap justify-center gap-1.5">
                    {NOTE_TEMPLATES.map((tpl) => (
                      <button
                        key={tpl.label}
                        type="button"
                        onClick={() => createNote(tpl)}
                        className="px-2.5 py-1 rounded-lg text-[11px] font-medium rc-card border rc-border hover:border-amber-500 cursor-pointer"
                      >
                        + {tpl.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-1.5 max-h-[560px] overflow-y-auto rc-scroll-pane pr-0.5">
                {sortedJournal.map((n) => {
                  const selected = n.id === activeNote?.id;
                  const meta = CATEGORY_META[n.category];
                  return (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => setSelectedJournalId(n.id)}
                      className={`w-full text-left p-3 rounded-xl border transition-colors cursor-pointer space-y-1.5 ${
                        selected
                          ? 'border-amber-500 bg-amber-50/70 dark:bg-amber-950/35'
                          : 'rc-subtle rc-border hover:border-amber-500/60'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="font-bold text-sm truncate flex items-center gap-1">
                          {n.pinned && <Pin className="w-3 h-3 text-amber-500 shrink-0 fill-amber-500" />}
                          <span className="truncate">{n.title || '未命名笔记'}</span>
                        </div>
                        <span className="text-[10px] rc-muted shrink-0 tabular-nums">{formatShortTime(n.updatedAt)}</span>
                      </div>
                      <p className="text-xs rc-muted line-clamp-2 leading-relaxed">
                        {n.content.trim() || '点击右侧开始记录词根规律、真题语境或发音要点...'}
                      </p>
                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${meta.badgeCls}`}>
                          {meta.label}
                        </span>
                        {n.linkedWordIds.length > 0 && (
                          <span className="text-[10px] rc-muted inline-flex items-center gap-0.5">
                            <Link2 className="w-3 h-3" /> {n.linkedWordIds.length} 词
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right editor / live preview */}
          <div className="lg:col-span-8 rc-card rounded-2xl p-5 space-y-4">
            {!activeNote ? (
              <div className="py-16 text-center space-y-4">
                <div className="w-12 h-12 rounded-2xl bg-amber-50 dark:bg-amber-950/70 text-amber-600 dark:text-amber-400 mx-auto flex items-center justify-center">
                  <Sparkles className="w-6 h-6" />
                </div>
                <div className="space-y-1">
                  <h2 className="text-base font-bold">开始你的第一篇联动学习笔记</h2>
                  <p className="text-xs rc-muted max-w-md mx-auto">
                    套用任意学习模板，或在正文插入 <code className="font-mono">[[单词]]</code> 随时关联词书里的词根拆解与音标发音。
                  </p>
                </div>
                <div className="flex flex-wrap justify-center gap-2 pt-1">
                  {NOTE_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.label}
                      type="button"
                      onClick={() => createNote(tpl)}
                      className="px-3.5 py-2 rounded-xl text-xs font-semibold rc-subtle border rc-border hover:border-amber-500 cursor-pointer"
                    >
                      + {tpl.label}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {/* Title & Controls */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-b rc-border pb-3">
                  <input
                    value={activeNote.title}
                    onChange={(e) => updateActiveNote({ title: e.target.value })}
                    placeholder="输入笔记标题..."
                    className="flex-1 min-w-[200px] text-lg font-bold bg-transparent focus:outline-none"
                  />
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <select
                      value={activeNote.category}
                      onChange={(e) => updateActiveNote({ category: e.target.value as NotebookCategory })}
                      className="px-2.5 py-1.5 rounded-lg rc-subtle border rc-border text-xs font-medium focus:outline-none focus:border-amber-500 cursor-pointer"
                    >
                      {(Object.keys(CATEGORY_META) as NotebookCategory[]).map((cat) => (
                        <option key={cat} value={cat}>
                          {CATEGORY_META[cat].label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => setPreviewMode((v) => !v)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                        previewMode
                          ? 'bg-amber-600 text-white border-amber-600'
                          : 'rc-subtle rc-border hover:border-amber-500'
                      }`}
                    >
                      {previewMode ? <Edit3 className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      {previewMode ? '返回编辑' : '互动预览'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const md = `# ${activeNote.title || '未命名笔记'}\n\n${activeNote.content}`;
                        navigator.clipboard?.writeText(md).then(
                          () => {
                            setCopiedNote(true);
                            window.setTimeout(() => setCopiedNote(false), 1600);
                          },
                          () => {}
                        );
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg rc-subtle border rc-border rc-muted hover:text-current hover:border-amber-500 text-xs cursor-pointer"
                      title="复制当前笔记 Markdown 原文"
                    >
                      {copiedNote ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                      <span className="hidden sm:inline">{copiedNote ? '已复制' : '复制'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => updateActiveNote({ pinned: !activeNote.pinned })}
                      className={`p-1.5 rounded-lg border cursor-pointer ${
                        activeNote.pinned
                          ? 'bg-amber-50 text-amber-700 border-amber-300 dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-700'
                          : 'rc-subtle rc-border rc-muted hover:text-current'
                      }`}
                      title={activeNote.pinned ? '取消置顶' : '置顶笔记'}
                    >
                      <Pin className="w-4 h-4" />
                    </button>
                    {confirmDeleteId === activeNote.id ? (
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDeleteId(null);
                          deleteNote(activeNote.id);
                        }}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 text-white hover:bg-rose-700 transition-colors cursor-pointer"
                      >
                        确认删除
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(activeNote.id)}
                        className="p-1.5 rounded-lg rc-subtle border rc-border rc-muted hover:text-rose-500 hover:border-rose-400 cursor-pointer"
                        title="删除此笔记（需二次确认）"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Quick template & word inserter toolbar */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="relative flex-1 min-w-[220px] max-w-sm">
                    <Link2 className="w-3.5 h-3.5 rc-muted absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      value={insertQuery}
                      onChange={(e) => setInsertQuery(e.target.value)}
                      placeholder="搜词书单词并插入 [[词卡链接]]..."
                      className="w-full pl-8 pr-3 py-1.5 rounded-xl rc-subtle border rc-border text-xs focus:outline-none focus:border-amber-500"
                    />
                    {insertSuggestions.length > 0 && (
                      <div className="absolute left-0 right-0 top-9 z-20 rc-card rounded-xl shadow-xl p-1.5 space-y-0.5">
                        {insertSuggestions.map((w) => (
                          <button
                            key={w.id}
                            type="button"
                            onClick={() => insertWordIntoActiveNote(w)}
                            className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 flex items-center justify-between gap-2 text-xs cursor-pointer"
                          >
                            <span className="font-word font-bold">{w.word}</span>
                            <span className="rc-muted truncate">{w.definition}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {NOTE_TEMPLATES.map((tpl) => (
                      <button
                        key={tpl.label}
                        type="button"
                        onClick={() =>
                          updateActiveNote({
                            content: activeNote.content.trim()
                              ? `${activeNote.content}\n\n${tpl.content}`
                              : tpl.content,
                          })
                        }
                        className="px-2 py-1 rounded-lg text-[11px] rc-subtle border rc-border rc-muted hover:border-amber-500 hover:text-current cursor-pointer"
                        title="追加模板结构到当前笔记"
                      >
                        +{tpl.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Editor or Interactive Preview */}
                {!previewMode ? (
                  <textarea
                    ref={editorRef}
                    value={activeNote.content}
                    onChange={(e) => updateActiveNote({ content: e.target.value })}
                    rows={12}
                    placeholder="在这里整理你的词根规律、易混辨析、真题例句或发音心得...&#10;小技巧：输入 [[单词]]（例如 [[respect]]）或 /音标/（例如 /θ/），下方会自动生成可发音、可放大的互动知识卡片！"
                    className="w-full p-4 rounded-xl rc-subtle border rc-border text-sm leading-relaxed focus:outline-none focus:border-amber-500 resize-y font-sans"
                  />
                ) : (
                  <div className="min-h-[260px] p-4 rounded-xl rc-subtle border rc-border space-y-1.5">
                    {activeNote.content.trim() ? (
                      activeNote.content.split('\n').map((line, i) => renderInteractivePreviewLine(line, i))
                    ) : (
                      <p className="text-xs rc-muted">暂无正文内容</p>
                    )}
                  </div>
                )}

                {/* Auto-linked Interactive Word & Phoneme Cards */}
                {(activeLinkedWords.length > 0 || activeLinkedPhonemes.length > 0) && (
                  <div className="rounded-xl rc-subtle border rc-border p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold inline-flex items-center gap-1.5 text-amber-700 dark:text-amber-300">
                        <Sparkles className="w-3.5 h-3.5" />
                        笔记双向关联知识卡（点击听发音 / 打开放大镜）
                      </span>
                      <span className="text-[11px] rc-muted">
                        共关联 {activeLinkedWords.length} 词
                        {activeLinkedPhonemes.length > 0 ? ` · ${activeLinkedPhonemes.length} 音标` : ''}
                      </span>
                    </div>

                    {activeLinkedPhonemes.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {activeLinkedPhonemes.map((sym) => {
                          const p = PHONEME_BY_SYMBOL.get(sym)!;
                          return (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => {
                                speakPhoneme(p, settings.accent, 'sound');
                                onJumpToPhoneme(p.id);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-mono font-bold bg-sky-50 text-sky-800 border border-sky-200 hover:bg-sky-100 dark:bg-sky-950/70 dark:text-sky-200 dark:border-sky-700/70 dark:hover:bg-sky-900/70 cursor-pointer"
                              title={`点击发声并前往音标库学习 /${p.symbol}/（${p.nameZh}）`}
                            >
                              /{p.symbol}/ <span className="font-sans font-normal text-[11px]">{p.nameZh}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {activeLinkedWords.map((w) => (
                        <div
                          key={w.id}
                          className="rc-card rounded-xl px-3 py-2 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => onSelectWord(w.id, activeLinkedWords.map((x) => x.id))}
                                className="font-word font-bold text-sm hover:text-amber-600 dark:hover:text-amber-400 cursor-pointer"
                              >
                                {w.word}
                              </button>
                              <span className="font-mono text-[11px] rc-muted">
                                /{w.ipa || resolveWordIpa(w.canonical)}/
                              </span>
                            </div>
                            <p className="text-[11px] rc-muted truncate">{w.definition}</p>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => speakWord(w.word, settings.accent, settings.speechRate)}
                              className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 rc-muted hover:text-amber-500 cursor-pointer"
                              title="朗读单词"
                            >
                              <Volume2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onSelectWord(w.id, activeLinkedWords.map((x) => x.id))}
                              className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 rc-muted hover:text-amber-500 cursor-pointer"
                              title="打开词卡放大镜"
                            >
                              <Maximize2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between text-[11px] rc-muted pt-1">
                  <span>字数：{activeNote.content.length} · 自动实时保存至本地</span>
                  <span>上次编辑：{formatShortTime(activeNote.updatedAt)}</span>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* SubTab 2: All Per-Word Notes Aggregated */}
      {subTab === 'word_notes' && (
        <div className="space-y-4">
          <div className="rc-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1">
              <div className="relative flex-1 min-w-[200px] max-w-xs">
                <Search className="w-3.5 h-3.5 rc-muted absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={wordNoteQuery}
                  onChange={(e) => setWordNoteQuery(e.target.value)}
                  placeholder="搜索已记笔记的单词或笔记内容..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-xl rc-subtle border rc-border text-xs focus:outline-none focus:border-amber-500"
                />
              </div>
              <div className="inline-flex rounded-xl border rc-border overflow-hidden text-xs">
                {([
                  ['all', '全部'],
                  ['unmastered', '未掌握'],
                  ['starred', '已标星'],
                ] as ['all' | 'unmastered' | 'starred', string][]).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setWordNoteFilter(k)}
                    className={`px-3 py-1.5 cursor-pointer ${
                      wordNoteFilter === k ? 'bg-amber-600 text-white font-semibold' : 'rc-subtle rc-muted'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <div className="relative w-52">
                <Plus className="w-3.5 h-3.5 rc-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  value={addWordNoteQuery}
                  onChange={(e) => setAddWordNoteQuery(e.target.value)}
                  placeholder="快速给新词添加助记..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-xl rc-subtle border rc-border text-xs focus:outline-none focus:border-amber-500"
                />
                {addWordNoteSuggestions.length > 0 && (
                  <div className="absolute left-0 right-0 top-9 z-20 rc-card rounded-xl shadow-xl p-1 space-y-0.5">
                    {addWordNoteSuggestions.map((w) => (
                      <button
                        key={w.id}
                        type="button"
                        onClick={() => {
                          setAddWordNoteQuery('');
                          onSelectWord(w.id);
                        }}
                        className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 text-xs flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <span className="font-word font-bold">{w.word}</span>
                        <span className="rc-muted truncate">{w.definition}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {Object.keys(notesMap).length > 0 && (
                <button
                  type="button"
                  onClick={() => onStartPractice('noted')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-amber-600 text-white hover:bg-amber-700 cursor-pointer"
                >
                  <GraduationCap className="w-3.5 h-3.5" />
                  刷全部笔记词 ({Object.keys(notesMap).length})
                </button>
              )}
            </div>
          </div>

          {notedWords.length === 0 ? (
            <div className="rc-card rounded-2xl p-10 text-center space-y-2">
              <p className="font-bold text-sm">
                {Object.keys(notesMap).length === 0 ? '尚未添加单词专属助记' : '当前筛选条件下没有匹配的笔记词'}
              </p>
              <p className="text-xs rc-muted">
                点击任意单词进入「放大镜」即可写下专属助记，所有单词笔记会自动汇聚于此并支持一键集中刷题。
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {notedWords.map(({ word, note, rec }) => {
                const mastered = rec?.status === 'mastered';
                const starred = Boolean(rec?.starred);
                return (
                  <div key={word.id} className="rc-card rc-cv-card rounded-2xl p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <button
                            type="button"
                            onClick={() => onSelectWord(word.id, notedWords.map((x) => x.word.id))}
                            className="font-word text-xl font-bold hover:text-amber-600 dark:hover:text-amber-400 cursor-pointer"
                          >
                            {word.word}
                          </button>
                          <button
                            type="button"
                            onClick={() => speakWord(word.word, settings.accent, settings.speechRate)}
                            className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 rc-muted hover:text-amber-500 cursor-pointer"
                            title="朗读"
                          >
                            <Volume2 className="w-4 h-4" />
                          </button>
                          {mastered && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300 font-semibold">
                              已掌握
                            </span>
                          )}
                        </div>
                        <PhoneticChips
                          ipa={word.ipa || resolveWordIpa(word.canonical)}
                          word={word.word}
                          accent={settings.accent}
                          speechRate={settings.speechRate}
                        />
                        <p className="text-xs font-medium">{word.definition}</p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => onToggleStar(word.id)}
                          className={`p-1.5 rounded-lg cursor-pointer ${
                            starred ? 'text-amber-500' : 'rc-muted hover:text-amber-500'
                          }`}
                          title={starred ? '取消标星' : '标星'}
                        >
                          <Star className={`w-4 h-4 ${starred ? 'fill-amber-500' : ''}`} />
                        </button>
                        <button
                          type="button"
                          onClick={() => onToggleMastered(word.id)}
                          className={`p-1.5 rounded-lg cursor-pointer ${
                            mastered ? 'text-emerald-500' : 'rc-muted hover:text-emerald-500'
                          }`}
                          title={mastered ? '取消掌握' : '标记掌握'}
                        >
                          <CheckCircle2 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onSelectWord(word.id, notedWords.map((x) => x.word.id))}
                          className="p-1.5 rounded-lg rc-muted hover:text-amber-500 cursor-pointer"
                          title="放大精讲"
                        >
                          <Maximize2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    <textarea
                      value={note}
                      onChange={(e) => onSaveWordNote(word.id, e.target.value)}
                      rows={2}
                      className="w-full px-3 py-2 rounded-xl rc-subtle border rc-border text-xs leading-relaxed focus:outline-none focus:border-amber-500 resize-none"
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SubTab 3: SRS Mistakes / Hard Words攻坚本 */}
      {subTab === 'mistakes' && (
        <div className="space-y-4">
          <div className="rc-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex flex-wrap rounded-xl border rc-border overflow-hidden text-xs">
              {([
                ['all', '全部高危词'],
                ['lapsed', `曾忘过 (${totalLapsedCount})`],
                ['starred', '已标星'],
                ['due', '今日到期'],
              ] as ['all' | 'lapsed' | 'starred' | 'due', string][]).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setMistakeFilter(k)}
                  className={`px-3 py-1.5 cursor-pointer ${
                    mistakeFilter === k ? 'bg-amber-600 text-white font-semibold' : 'rc-subtle rc-muted'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {hardWords.length > 0 && (
                <button
                  type="button"
                  onClick={handlePackMistakesToNote}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold rc-subtle border rc-border hover:border-amber-500 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />
                  一键生成错词笔记
                </button>
              )}
              {totalLapsedCount > 0 && (
                <button
                  type="button"
                  onClick={() => onStartPractice('lapsed')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-rose-600 text-white hover:bg-rose-700 cursor-pointer"
                >
                  <GraduationCap className="w-3.5 h-3.5" />
                  定向特训错词 ({totalLapsedCount})
                </button>
              )}
              <button
                type="button"
                onClick={() => onStartPractice('starred')}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-amber-600 text-white hover:bg-amber-700 cursor-pointer"
              >
                <Star className="w-3.5 h-3.5" />
                特训标星词
              </button>
            </div>
          </div>

          {hardWords.length === 0 ? (
            <div className="rc-card rounded-2xl p-10 text-center space-y-2.5">
              <div className="w-12 h-12 rounded-2xl bg-emerald-50 dark:bg-emerald-950/70 text-emerald-600 dark:text-emerald-400 mx-auto flex items-center justify-center">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <p className="font-bold text-sm">当前没有高危顽固错词！</p>
              <p className="text-xs rc-muted max-w-md mx-auto">
                在「复习与测验」中点「忘记」、或对难词点「⭐ 标星」后，系统会自动将它们收入本错词攻坚本，无需手动抄录。
              </p>
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => onStartPractice('all')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-amber-600 text-white hover:bg-amber-700 cursor-pointer"
                >
                  立即开始一轮刷词测验 <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              {hardWords.slice(0, 60).map(({ word, rec }) => {
                const mastered = rec?.status === 'mastered';
                const starred = Boolean(rec?.starred);
                return (
                  <div
                    key={word.id}
                    className="rc-card rc-cv-card rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                  >
                    <div className="space-y-1.5 min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <button
                          type="button"
                          onClick={() => onSelectWord(word.id, hardWords.map((x) => x.word.id))}
                          className="font-word text-lg font-bold hover:text-amber-600 dark:hover:text-amber-400 cursor-pointer"
                        >
                          {word.word}
                        </button>
                        <button
                          type="button"
                          onClick={() => speakWord(word.word, settings.accent, settings.speechRate)}
                          className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 rc-muted hover:text-amber-500 cursor-pointer"
                          title="朗读"
                        >
                          <Volume2 className="w-3.5 h-3.5" />
                        </button>
                        {rec && rec.lapses > 0 && (
                          <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-950/70 dark:text-rose-200 dark:border-rose-700/70">
                            忘过 {rec.lapses} 次
                          </span>
                        )}
                        {starred && (
                          <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/70 dark:text-amber-200 dark:border-amber-700/70">
                            ⭐ 已标星
                          </span>
                        )}
                      </div>
                      <PhoneticChips
                        ipa={word.ipa || resolveWordIpa(word.canonical)}
                        word={word.word}
                        accent={settings.accent}
                        speechRate={settings.speechRate}
                      />
                      <p className="text-xs font-medium">{word.definition}</p>
                      {word.formula && <p className="text-[11px] rc-muted">{word.formula}</p>}
                    </div>

                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 lg:w-[380px] shrink-0">
                      <input
                        value={notesMap[word.id] || ''}
                        onChange={(e) => onSaveWordNote(word.id, e.target.value)}
                        placeholder="写一句防忘助记，自动同步到词卡..."
                        className="flex-1 px-3 py-2 rounded-xl rc-subtle border rc-border text-xs focus:outline-none focus:border-amber-500"
                      />
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => onToggleMastered(word.id)}
                          className={`px-2.5 py-2 rounded-xl text-xs font-semibold border cursor-pointer ${
                            mastered
                              ? 'bg-emerald-600 text-white border-emerald-600'
                              : 'rc-subtle rc-border hover:border-emerald-500'
                          }`}
                        >
                          {mastered ? '已掌握' : '攻克'}
                        </button>
                        <button
                          type="button"
                          onClick={() => onSelectWord(word.id, hardWords.map((x) => x.word.id))}
                          className="p-2 rounded-xl rc-subtle border rc-border hover:border-amber-500 cursor-pointer"
                          title="打开放大镜"
                        >
                          <Maximize2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SubTab 4: Active-Recall Sentence / Story Weaving Workshop */}
      {subTab === 'weave' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left: Target Words Picker */}
          <div className="lg:col-span-5 rc-card rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-bold text-sm">目标串联词 ({weaveWords.length} / 8)</h2>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handlePickSmartWeaveWords(false)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 dark:bg-amber-950/70 dark:text-amber-200 dark:border-amber-700/70 dark:hover:bg-amber-900/70 cursor-pointer"
                >
                  <Sparkles className="w-3 h-3" /> 智能抽薄弱词
                </button>
                <button
                  type="button"
                  onClick={() => handlePickSmartWeaveWords(true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium rc-subtle border rc-border hover:border-amber-500 cursor-pointer"
                >
                  <Shuffle className="w-3 h-3" /> 随机换 5 词
                </button>
              </div>
            </div>

            {weaveWords.length < 8 && (
              <div className="relative">
                <Plus className="w-3.5 h-3.5 rc-muted absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={weavePickQuery}
                  onChange={(e) => setWeavePickQuery(e.target.value)}
                  placeholder="手动搜索词书单词加入串联池..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-xl rc-subtle border rc-border text-xs focus:outline-none focus:border-amber-500"
                />
                {weavePickSuggestions.length > 0 && (
                  <div className="absolute left-0 right-0 top-9 z-20 rc-card rounded-xl shadow-xl p-1 space-y-0.5">
                    {weavePickSuggestions.map((w) => (
                      <button
                        key={w.id}
                        type="button"
                        onClick={() => {
                          setWeaveWordIds((prev) => [...prev, w.id]);
                          setWeavePickQuery('');
                        }}
                        className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 text-xs flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <span className="font-word font-bold">{w.word}</span>
                        <span className="rc-muted truncate">{w.definition}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="space-y-2">
              {weaveWords.map((w) => {
                const used = wordMatchedInText(w, weaveText);
                return (
                  <div
                    key={w.id}
                    className={`rounded-xl border p-3 flex items-start justify-between gap-2 transition-colors ${
                      used
                        ? 'bg-emerald-50/70 border-emerald-300 dark:bg-emerald-950/35 dark:border-emerald-700/70'
                        : 'rc-subtle rc-border'
                    }`}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5">
                        {used && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />}
                        <button
                          type="button"
                          onClick={() => onSelectWord(w.id)}
                          className="font-word font-bold text-sm hover:text-amber-600 dark:hover:text-amber-400 cursor-pointer"
                        >
                          {w.word}
                        </button>
                        <button
                          type="button"
                          onClick={() => speakWord(w.word, settings.accent, settings.speechRate)}
                          className="p-0.5 rc-muted hover:text-amber-500 cursor-pointer"
                        >
                          <Volume2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <p className="text-[11px] rc-muted leading-snug">{w.definition}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setWeaveWordIds((prev) => prev.filter((id) => id !== w.id))}
                      className="p-1 rc-muted hover:text-rose-500 cursor-pointer shrink-0"
                      title="移出串联池"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right: Story Writing & TTS Playback */}
          <div className="lg:col-span-7 rc-card rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-bold text-base">多词串联造句 · 主动输出记更牢</h2>
                <p className="text-xs rc-muted mt-0.5">
                  试着用 1~3 句简短英文把左侧单词串成一个小场景，系统自动检测匹配（兼容复数/时态变形）并支持整段朗读。
                </p>
              </div>
              <span
                className={`px-3 py-1 rounded-full text-xs font-bold tabular-nums ${
                  weaveWords.length > 0 && weaveMatchedCount === weaveWords.length
                    ? 'bg-emerald-600 text-white'
                    : 'bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/70 dark:text-amber-200 dark:border-amber-700/70'
                }`}
              >
                已串联 {weaveMatchedCount} / {weaveWords.length} 词
              </span>
            </div>

            <textarea
              value={weaveText}
              onChange={(e) => {
                setWeaveText(e.target.value);
                setWeaveSavedTip(false);
              }}
              rows={8}
              placeholder="Write 1–3 short English sentences weaving the target words together...&#10;例如：The committee decided to respect every citizen's proposal before they institute the new policy."
              className="w-full p-4 rounded-xl rc-subtle border rc-border text-sm leading-relaxed focus:outline-none focus:border-amber-500 resize-y"
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                disabled={!weaveText.trim()}
                onClick={() => speakSentence(weaveText.trim(), settings.accent, Math.min(0.95, settings.speechRate))}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold rc-subtle border rc-border hover:border-amber-500 disabled:opacity-40 cursor-pointer"
              >
                <Volume2 className="w-4 h-4 text-amber-500" />
                朗读我的英文段落
              </button>

              <div className="flex items-center gap-2">
                {weaveSavedTip && <span className="text-xs text-emerald-600 dark:text-emerald-400 font-medium">已存入专题笔记！</span>}
                <button
                  type="button"
                  disabled={!weaveText.trim() || weaveWords.length === 0}
                  onClick={handleSaveWeaveAsNote}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-40 cursor-pointer"
                >
                  <BookMarked className="w-3.5 h-3.5" />
                  一键存入专题笔记
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
