import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  LayoutDashboard,
  Puzzle,
  GitBranch,
  Layers,
  GraduationCap,
  Upload,
  Search,
  Sun,
  Moon,
  Download,
  SlidersHorizontal,
  CheckCircle2,
  AlertCircle,
  Loader2,
  AudioLines,
  BookMarked,
  Keyboard,
  ArrowUp,
  CornerUpLeft,
  X,
  LayoutGrid,
} from 'lucide-react';
import type {
  ActivityLog,
  ActiveTab,
  AnalyzedBook,
  ExploreNode,
  NotebookEntry,
  PracticeScope,
  SrsRecord,
  StudyReturnAnchor,
  UserSettings,
  WordEntry,
} from './engine/types';
import {
  jumpExploreToIndex,
  popExploreNode,
  pushExploreNode,
  replaceTopExploreNode,
} from './store/exploreHistory';
import { exportCurrentBookAsHtml, type OfflineProgressBundle } from './engine/excelParser';
import { analyzeVocabularyBook } from './engine/analyzer';
import {
  deleteBookFromLibrary,
  getActiveBookId,
  listSavedBooksMeta,
  loadActivityLog,
  loadBookFromLibrary,
  loadJournalNotes,
  loadNotesMap,
  loadSettings,
  loadSrsMap,
  migrateLegacySrsMap,
  parseProgressBackup,
  recordStudyActivity,
  registerStorageErrorHandler,
  reviewSrsItem,
  sanitizeJournalNotes,
  saveActivityLog,
  saveBookToLibrary,
  saveJournalNotes,
  saveNotesMap,
  saveSettings,
  saveSrsMap,
  setActiveBookId,
  toggleWordMastered,
  type StoredBookMeta,
} from './store/storage';
import { Dashboard } from './components/Dashboard';
import { PhoneticsStudio } from './components/PhoneticsStudio';
import { NotebookStudio } from './components/NotebookStudio';
import { MorphemeVault } from './components/MorphemeVault';
import { MorphemeDrawer } from './components/MorphemeDrawer';
import { WordSpotlightModal } from './components/WordSpotlightModal';
import { FamilyStudio } from './components/FamilyStudio';
import { StandaloneStudio } from './components/StandaloneStudio';
import { PracticeArena } from './components/PracticeArena';
import { ExcelImporter } from './components/ExcelImporter';
import { CommandSearch } from './components/CommandSearch';
import { ShortcutsModal } from './components/ShortcutsModal';
import { cancelSpeechSequence, registerSpeechWarningHandler } from './utils/speech';

declare global {
  interface Window {
    __ROOTCRAFT_PRELOADED__?: AnalyzedBook;
    __ROOTCRAFT_PRELOADED_PROGRESS__?: OfflineProgressBundle;
  }
}

const DEFAULT_BUILTIN_BOOK_ID = 'builtin_cet6_1771';
const CURRENT_ENGINE_VERSION = '3.0.0-pure-code';

/**
 * Automatically upgrades any legacy v2.x IndexedDB cached book to v3.0 pure-code analysis
 * while preserving its exact bookId so all SRS records, stars, and notes stay 100% bound.
 */
async function maybeUpgradeBookToV3(loaded: AnalyzedBook): Promise<AnalyzedBook> {
  if (loaded.meta.engineVersion === CURRENT_ENGINE_VERSION) return loaded;
  if (!loaded.words || loaded.words.length === 0) return loaded;
  try {
    const upgraded = analyzeVocabularyBook({
      bookName: loaded.meta.bookName,
      skippedHeader: loaded.meta.skippedHeader,
      duplicates: loaded.meta.duplicates || [],
      entries: loaded.words.map((w) => ({
        row: w.row,
        word: w.word,
        definition: w.definition,
        isDuplicate: w.isDuplicate,
      })),
    });
    upgraded.meta.bookId = loaded.meta.bookId;
    if (loaded.meta.importedAt) upgraded.meta.importedAt = loaded.meta.importedAt;
    await saveBookToLibrary(upgraded);
    return upgraded;
  } catch {
    return loaded;
  }
}

function getPreloadedBook(): AnalyzedBook | null {
  if (typeof window !== 'undefined' && window.__ROOTCRAFT_PRELOADED__) {
    const b = window.__ROOTCRAFT_PRELOADED__;
    if (!b.meta.bookId) b.meta.bookId = `preloaded_${b.meta.bookName}`;
    return b;
  }
  return null;
}

async function fetchDefaultBuiltinBook(): Promise<AnalyzedBook> {
  const resp = await fetch('./default-book.json');
  if (!resp.ok) {
    throw new Error(`无法加载内置词书（HTTP ${resp.status}）`);
  }
  const b = (await resp.json()) as AnalyzedBook;
  if (!b.meta.bookId) b.meta.bookId = DEFAULT_BUILTIN_BOOK_ID;
  return b;
}

const NAV_ITEMS: { key: ActiveTab; label: string; short: string; icon: typeof LayoutDashboard }[] = [
  { key: 'dashboard', label: '学习概览', short: '概览', icon: LayoutDashboard },
  { key: 'phonetics', label: '国际音标库', short: '音标', icon: AudioLines },
  { key: 'morphemes', label: '词素专学库', short: '词素', icon: Puzzle },
  { key: 'derivatives', label: '派生词分组', short: '派生', icon: GitBranch },
  { key: 'standalone', label: '其他独立词', short: '独立', icon: Layers },
  { key: 'notebook', label: '学习笔记本', short: '笔记', icon: BookMarked },
  { key: 'practice', label: '复习与测验', short: '测验', icon: GraduationCap },
  { key: 'import', label: '导入与导出', short: '导入', icon: Upload },
];

const MOBILE_PRIMARY_KEYS: ActiveTab[] = ['dashboard', 'derivatives', 'standalone', 'practice'];
const MOBILE_MORE_META: {
  key: ActiveTab;
  desc: string;
  iconBg: string;
}[] = [
  {
    key: 'phonetics',
    desc: '44 音标点读与辨音',
    iconBg: 'bg-rose-50 text-rose-600 dark:bg-rose-950/70 dark:text-rose-300',
  },
  {
    key: 'morphemes',
    desc: '词根与前后缀精讲',
    iconBg: 'bg-blue-50 text-blue-600 dark:bg-blue-950/70 dark:text-blue-300',
  },
  {
    key: 'notebook',
    desc: '专题笔记、错词与造句',
    iconBg: 'bg-violet-50 text-violet-600 dark:bg-violet-950/70 dark:text-violet-300',
  },
  {
    key: 'import',
    desc: '导入词表与进度备份',
    iconBg: 'bg-amber-50 text-amber-700 dark:bg-amber-950/70 dark:text-amber-300',
  },
];

interface ToastMsg {
  kind: 'success' | 'error';
  text: string;
}

export default function App() {
  const preloaded = useMemo(getPreloadedBook, []);
  const [book, setBook] = useState<AnalyzedBook | null>(preloaded);
  const [bootLoading, setBootLoading] = useState<boolean>(!preloaded);
  const [bootError, setBootError] = useState<string | null>(null);
  const [savedBooks, setSavedBooks] = useState<StoredBookMeta[]>(() => listSavedBooksMeta());
  const [settings, setSettings] = useState<UserSettings>(loadSettings);
  const [srsMap, setSrsMap] = useState<Record<string, SrsRecord>>({});
  const [notesMap, setNotesMap] = useState<Record<string, string>>({});
  const [journalNotes, setJournalNotes] = useState<NotebookEntry[]>([]);
  const [activityLog, setActivityLog] = useState<ActivityLog>(loadActivityLog);
  const [tab, setTab] = useState<ActiveTab>('dashboard');
  const [practiceScope, setPracticeScope] = useState<PracticeScope>('all');
  const [initialPhonemeId, setInitialPhonemeId] = useState<string | null>(null);
  const [initialJournalId, setInitialJournalId] = useState<string | null>(null);
  const [exploreStack, setExploreStack] = useState<ExploreNode[]>([]);
  const [returnAnchor, setReturnAnchor] = useState<StudyReturnAnchor | null>(null);
  const [selectedFamilyId, setSelectedFamilyId] = useState<string | null>(null);
  const [familyFocusWord, setFamilyFocusWord] = useState<string | null>(null);
  const [standaloneFocusWord, setStandaloneFocusWord] = useState<string | null>(null);
  const [filterResetTick, setFilterResetTick] = useState(0);
  const [searchOpen, setSearchOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [showBackToTop, setShowBackToTop] = useState(false);
  const [exportingHtml, setExportingHtml] = useState(false);
  const [toast, setToast] = useState<ToastMsg | null>(null);

  const settingsRef = useRef<HTMLDivElement>(null);
  const toastTimerRef = useRef<number | null>(null);
  const pendingScrollYRef = useRef<number | null>(null);

  const activeExplore = exploreStack[exploreStack.length - 1] || null;
  const spotlightWordId = activeExplore?.kind === 'word' ? activeExplore.id : null;
  const spotlightContextIds = useMemo(
    () => (activeExplore?.kind === 'word' ? activeExplore.contextWordIds || [] : []),
    [activeExplore]
  );
  const activeMorphemeId = activeExplore?.kind === 'morpheme' ? activeExplore.id : null;

  const showToast = useCallback((kind: ToastMsg['kind'], text: string) => {
    setToast({ kind, text });
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3800);
  }, []);

  const loadAndMigrateSrs = useCallback((targetBook: AnalyzedBook) => {
    const key = targetBook.meta.bookId || targetBook.meta.bookName;
    const raw = loadSrsMap(key);
    const { map, migrated } = migrateLegacySrsMap(raw, targetBook.words);
    if (migrated) saveSrsMap(key, map);
    let finalSrs = map;
    let finalNotes = loadNotesMap(key);
    let finalJournal = loadJournalNotes(key);

    // Hydrate bundled progress from offline HTML if present and current device has no local progress yet
    const bundled = typeof window !== 'undefined' ? window.__ROOTCRAFT_PRELOADED_PROGRESS__ : undefined;
    if (
      bundled &&
      Object.keys(finalSrs).length === 0 &&
      Object.keys(finalNotes).length === 0 &&
      finalJournal.length === 0
    ) {
      try {
        const fakeJson = JSON.stringify({
          version: 2,
          srs: bundled.srsMap || {},
          notes: bundled.notesMap || {},
          journal: bundled.journalNotes || [],
          activity: bundled.activityLog || {},
        });
        const parsed = parseProgressBackup(fakeJson);
        const mig = migrateLegacySrsMap(parsed.records, targetBook.words);
        finalSrs = mig.map;
        finalNotes = parsed.notes;
        finalJournal = sanitizeJournalNotes(parsed.journal);
        if (Object.keys(finalSrs).length > 0) saveSrsMap(key, finalSrs);
        if (Object.keys(finalNotes).length > 0) saveNotesMap(key, finalNotes);
        if (finalJournal.length > 0) saveJournalNotes(key, finalJournal);
        if (parsed.activity && Object.keys(parsed.activity).length > 0) {
          saveActivityLog(parsed.activity);
          setActivityLog(parsed.activity);
        }
        delete window.__ROOTCRAFT_PRELOADED_PROGRESS__;
        showToast('success', '已自动恢复离线文件内附带的学习进度与笔记本');
      } catch {
        // ignore malformed embedded progress
      }
    }

    setSrsMap(finalSrs);
    setNotesMap(finalNotes);
    setJournalNotes(finalJournal);
  }, [showToast]);

  // Register global storage quota & speech availability warning handlers
  useEffect(() => {
    registerStorageErrorHandler((msg) => showToast('error', msg));
    registerSpeechWarningHandler((msg) => showToast('error', msg));
    return () => {
      registerStorageErrorHandler(null);
      registerSpeechWarningHandler(null);
    };
  }, [showToast]);

  // Boot book loader: preloaded single-file -> active IndexedDB book -> default-book.json
  useEffect(() => {
    let cancelled = false;
    async function boot() {
      if (preloaded) {
        loadAndMigrateSrs(preloaded);
        setBootLoading(false);
        return;
      }
      setBootLoading(true);
      setBootError(null);
      try {
        const lastId = getActiveBookId();
        if (lastId && lastId !== DEFAULT_BUILTIN_BOOK_ID) {
          const rawLoaded = await loadBookFromLibrary(lastId);
          if (rawLoaded && !cancelled) {
            const loaded = await maybeUpgradeBookToV3(rawLoaded);
            if (!cancelled) {
              setSavedBooks(listSavedBooksMeta());
              setBook(loaded);
              loadAndMigrateSrs(loaded);
              setBootLoading(false);
              return;
            }
          }
        }
        const builtin = await fetchDefaultBuiltinBook();
        if (!cancelled) {
          setBook(builtin);
          loadAndMigrateSrs(builtin);
          setBootLoading(false);
        }
      } catch (err) {
        if (!cancelled) {
          setBootError(err instanceof Error ? err.message : '加载词书失败');
          setTab('import');
          setBootLoading(false);
        }
      }
    }
    void boot();
    return () => {
      cancelled = true;
    };
  }, [preloaded, loadAndMigrateSrs]);

  // Theme class sync
  useEffect(() => {
    document.documentElement.classList.toggle('dark', settings.theme === 'dark');
    saveSettings(settings);
  }, [settings]);

  // Click-outside to close settings popover
  useEffect(() => {
    if (!settingsOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (settingsRef.current && !settingsRef.current.contains(e.target as Node)) {
        setSettingsOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [settingsOpen]);

  // Single race-free body scroll lock whenever a full-screen drawer/modal is open
  useEffect(() => {
    const locked = Boolean(activeMorphemeId || spotlightWordId || searchOpen || shortcutsOpen || mobileMoreOpen);
    document.body.style.overflow = locked ? 'hidden' : '';
    return () => {
      document.body.style.overflow = '';
    };
  }, [activeMorphemeId, spotlightWordId, searchOpen, shortcutsOpen, mobileMoreOpen]);

  // Scroll to top (or restore saved anchor scrollY) & cancel ongoing speech when switching primary tabs
  useEffect(() => {
    cancelSpeechSequence();
    const targetY = pendingScrollYRef.current;
    pendingScrollYRef.current = null;
    if (targetY !== null) {
      window.requestAnimationFrame(() => window.scrollTo({ top: targetY, behavior: 'auto' }));
    } else {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, [tab]);

  // Show floating back-to-top pill on long pages (rAF-throttled, zero scroll-frame jank)
  useEffect(() => {
    let rafId = 0;
    const onScroll = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        const next = window.scrollY > 480;
        setShowBackToTop((prev) => (prev === next ? prev : next));
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  // Ctrl+K / Cmd+K, ?, Backspace/Alt+ArrowLeft (explore back), and Escape shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      const inEditable = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShortcutsOpen(false);
        setSearchOpen((v) => !v);
      } else if (!inEditable && e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setSearchOpen(false);
        setShortcutsOpen((v) => !v);
      } else if (
        !inEditable &&
        !searchOpen &&
        !shortcutsOpen &&
        exploreStack.length > 1 &&
        (e.key === 'Backspace' || (e.altKey && e.key === 'ArrowLeft'))
      ) {
        e.preventDefault();
        setExploreStack((prev) => popExploreNode(prev));
      } else if (e.key === 'Escape') {
        if (exploreStack.length > 0) {
          setExploreStack([]);
        } else if (shortcutsOpen) {
          setShortcutsOpen(false);
        } else if (mobileMoreOpen) {
          setMobileMoreOpen(false);
        } else {
          setSearchOpen(false);
          setSettingsOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [exploreStack.length, searchOpen, shortcutsOpen, mobileMoreOpen]);

  const bookKey = book ? book.meta.bookId || book.meta.bookName : 'default';

  const wordsById = useMemo(() => new Map((book?.words || []).map((w) => [w.id, w])), [book?.words]);
  const morphemesById = useMemo(() => new Map((book?.morphemes || []).map((m) => [m.id, m])), [book?.morphemes]);
  const familiesById = useMemo(() => new Map((book?.families || []).map((f) => [f.id, f])), [book?.families]);

  const effectiveStandaloneWords = useMemo(
    () =>
      (book?.words || []).filter((w) =>
        settings.singleRootInDerivative
          ? w.track === 'standalone'
          : w.track === 'standalone' || w.subType === 'single_root'
      ),
    [book?.words, settings.singleRootInDerivative]
  );

  const updateSrs = useCallback(
    (next: Record<string, SrsRecord>) => {
      setSrsMap(next);
      saveSrsMap(bookKey, next);
    },
    [bookKey]
  );

  const bumpActivity = useCallback((deltaReviewed: number, deltaMastered: number) => {
    setActivityLog((prev) => recordStudyActivity(prev, deltaReviewed, deltaMastered));
  }, []);

  const handleRateWord = useCallback(
    (wordId: string, q: 1 | 2 | 3) => {
      let newlyMastered = false;
      setSrsMap((prev) => {
        const wasMastered = prev[wordId]?.status === 'mastered';
        const updated = reviewSrsItem(prev[wordId], wordId, q);
        if (!wasMastered && updated.status === 'mastered') newlyMastered = true;
        const next = { ...prev, [wordId]: updated };
        saveSrsMap(bookKey, next);
        return next;
      });
      bumpActivity(1, newlyMastered ? 1 : 0);
    },
    [bookKey, bumpActivity]
  );

  const handleRestoreWordSrs = useCallback(
    (wordId: string, prevRecord: SrsRecord | undefined) => {
      setSrsMap((prev) => {
        const next = { ...prev };
        if (prevRecord) next[wordId] = prevRecord;
        else delete next[wordId];
        saveSrsMap(bookKey, next);
        return next;
      });
    },
    [bookKey]
  );

  const handleToggleWordMastered = useCallback(
    (wordId: string) => {
      let becameMastered = false;
      setSrsMap((prev) => {
        const wasMastered = prev[wordId]?.status === 'mastered';
        const updated = toggleWordMastered(prev[wordId], wordId);
        becameMastered = !wasMastered && updated.status === 'mastered';
        const next = { ...prev, [wordId]: updated };
        saveSrsMap(bookKey, next);
        return next;
      });
      if (becameMastered) bumpActivity(1, 1);
    },
    [bookKey, bumpActivity]
  );

  const handleSaveNote = useCallback(
    (wordId: string, note: string) => {
      setNotesMap((prev) => {
        const next = { ...prev };
        if (note.trim()) next[wordId] = note;
        else delete next[wordId];
        saveNotesMap(bookKey, next);
        return next;
      });
    },
    [bookKey]
  );

  const handleSaveJournalNotes = useCallback(
    (next: NotebookEntry[]) => {
      setJournalNotes(next);
      saveJournalNotes(bookKey, next);
    },
    [bookKey]
  );

  const captureReturnAnchor = useCallback(
    (targetTab: ActiveTab, targetFamilyId?: string | null) => {
      // Only create a return anchor when detouring away from an active study tab (not initial launch from dashboard)
      if (tab === 'dashboard' || tab === 'import') return;
      if (tab === targetTab && (!targetFamilyId || targetFamilyId === selectedFamilyId)) return;
      // Preserve existing origin anchor so multi-hop detours always lead back to where study started
      setReturnAnchor((existing) => {
        if (existing) return existing;
        const navLabel = NAV_ITEMS.find((i) => i.key === tab)?.label || tab;
        const effectiveFam =
          tab === 'derivatives'
            ? (selectedFamilyId ? familiesById.get(selectedFamilyId) : book?.families.find((f) => f.subType === 'root_family'))
            : undefined;
        const famLabel = effectiveFam?.title;
        const originNode = exploreStack[0];
        const wordLabel =
          originNode?.kind === 'word'
            ? originNode.label
            : activeExplore?.kind === 'word'
            ? activeExplore.label
            : undefined;
        return {
          tab,
          tabLabel: famLabel ? `${navLabel} · ${famLabel}` : navLabel,
          selectedFamilyId: tab === 'derivatives' ? effectiveFam?.id || selectedFamilyId : selectedFamilyId,
          spotlightWordId: originNode?.kind === 'word' ? originNode.id : spotlightWordId,
          spotlightWordLabel: wordLabel,
          exploreStackSnapshot: exploreStack.length > 0 ? [...exploreStack] : undefined,
          scrollY: window.scrollY,
        };
      });
    },
    [tab, selectedFamilyId, familiesById, book?.families, exploreStack, activeExplore, spotlightWordId]
  );

  const handleExtractWordToNotebook = useCallback(
    (word: WordEntry) => {
      const now = Date.now();
      const existingNote = notesMap[word.id] ? `\n- 我的助记：${notesMap[word.id]}` : '';
      const formulaLine = word.formula ? `\n- 构词拆解：${word.formula}` : '';
      const bridgeLine = word.bridge ? `\n- 词义桥梁：${word.bridge}` : '';
      const entry: NotebookEntry = {
        id: `nb_${now}_${Math.random().toString(36).slice(2, 6)}`,
        title: `精学摘录 · ${word.word}`,
        category: word.track === 'derivative' ? 'root_law' : 'general',
        pinned: false,
        linkedWordIds: [word.id],
        content: `## 核心词条\n- [[${word.word}]] \`/${word.ipa || ''}/\`：${word.definition}${formulaLine}${bridgeLine}${existingNote}\n\n## 我的拓展例句 / 辨析\n> `,
        createdAt: now,
        updatedAt: now,
      };
      setJournalNotes((prev) => {
        const next = [entry, ...prev];
        saveJournalNotes(bookKey, next);
        return next;
      });
      captureReturnAnchor('notebook');
      setExploreStack([]);
      setInitialJournalId(entry.id);
      setTab('notebook');
      showToast('success', `已将「${word.word}」摘录至专题笔记本`);
    },
    [bookKey, notesMap, showToast, captureReturnAnchor]
  );

  const handleOpenSpotlight = useCallback(
    (wordId: string, contextIds?: string[]) => {
      const w = wordsById.get(wordId);
      const label = w?.word || wordId.replace(/^w:/, '');
      setExploreStack((prev) => pushExploreNode(prev, { kind: 'word', id: wordId, label, contextWordIds: contextIds }));
    },
    [wordsById]
  );

  const handleCycleSpotlightWord = useCallback(
    (wordId: string) => {
      const w = wordsById.get(wordId);
      const label = w?.word || wordId.replace(/^w:/, '');
      setExploreStack((prev) => {
        const top = prev[prev.length - 1];
        const ctx = top?.kind === 'word' ? top.contextWordIds : undefined;
        return replaceTopExploreNode(prev, { kind: 'word', id: wordId, label, contextWordIds: ctx });
      });
    },
    [wordsById]
  );

  const handleOpenMorpheme = useCallback(
    (morphemeId: string) => {
      const m = morphemesById.get(morphemeId);
      const label = m ? m.display.split('/')[0].trim() : morphemeId;
      setExploreStack((prev) => pushExploreNode(prev, { kind: 'morpheme', id: morphemeId, label }));
    },
    [morphemesById]
  );

  const handleExploreBack = useCallback(() => {
    setExploreStack((prev) => popExploreNode(prev));
  }, []);

  const handleExploreJump = useCallback((idx: number) => {
    setExploreStack((prev) => jumpExploreToIndex(prev, idx));
  }, []);

  const handleCloseExplore = useCallback(() => {
    setExploreStack([]);
  }, []);

  const handleReturnToAnchor = useCallback(() => {
    if (!returnAnchor) return;
    const anchor = returnAnchor;
    const sameTab = anchor.tab === tab;
    setReturnAnchor(null);
    setFamilyFocusWord(null);
    setStandaloneFocusWord(null);
    setFilterResetTick((t) => t + 1);
    setSelectedFamilyId(anchor.selectedFamilyId);
    if (sameTab) {
      pendingScrollYRef.current = null;
      window.requestAnimationFrame(() => window.scrollTo({ top: anchor.scrollY, behavior: 'auto' }));
    } else {
      pendingScrollYRef.current = anchor.scrollY;
      setTab(anchor.tab);
    }
    if (anchor.exploreStackSnapshot && anchor.exploreStackSnapshot.length > 0) {
      setExploreStack(anchor.exploreStackSnapshot);
    } else {
      setExploreStack([]);
    }
  }, [returnAnchor, tab]);

  const handleSelectNavTab = useCallback((nextTab: ActiveTab) => {
    setReturnAnchor(null);
    setExploreStack([]);
    setMobileMoreOpen(false);
    setTab(nextTab);
  }, []);

  const handleToggleStar = useCallback(
    (wordId: string) => {
      setSrsMap((prev) => {
        const cur = prev[wordId] || {
          itemId: wordId,
          ease: 2.5,
          interval: 0,
          reps: 0,
          lapses: 0,
          dueAt: Date.now(),
          status: 'new' as const,
          starred: false,
        };
        const next = { ...prev, [wordId]: { ...cur, starred: !cur.starred } };
        saveSrsMap(bookKey, next);
        return next;
      });
    },
    [bookKey]
  );

  const handleToggleMorphemeMastered = useCallback(
    (morphemeId: string) => {
      setSrsMap((prev) => {
        const cur = prev[morphemeId];
        const nextStatus = cur?.status === 'mastered' ? 'learning' : 'mastered';
        const nextRec: SrsRecord = {
          itemId: morphemeId,
          ease: 2.5,
          interval: nextStatus === 'mastered' ? 14 : 1,
          reps: nextStatus === 'mastered' ? 2 : 0,
          lapses: cur?.lapses || 0,
          dueAt: Date.now() + (nextStatus === 'mastered' ? 14 : 1) * 86400_000,
          status: nextStatus,
          lastReviewedAt: Date.now(),
        };
        const next = { ...prev, [morphemeId]: nextRec };
        saveSrsMap(bookKey, next);
        return next;
      });
    },
    [bookKey]
  );

  const handleBookAnalyzed = async (newBook: AnalyzedBook) => {
    const res = await saveBookToLibrary(newBook);
    newBook.meta.bookId = res.id;
    setBook(newBook);
    setBootError(null);
    setSavedBooks(listSavedBooksMeta());
    loadAndMigrateSrs(newBook);
    setSelectedFamilyId(null);
    setExploreStack([]);
    setReturnAnchor(null);
    setStandaloneFocusWord(null);
    if (!res.persisted) {
      showToast('error', '当前浏览器受限，词书仅在本次会话生效（无法写入本地词书库），建议导出离线 HTML 备份');
    } else if (res.reusedExisting) {
      showToast('success', `已更新同名词书「${newBook.meta.bookName}」，原有学习进度已自动保留`);
    }
  };

  const handleSwitchBook = async (id: string) => {
    const rawLoaded = await loadBookFromLibrary(id);
    if (rawLoaded) {
      const wasLegacy = rawLoaded.meta.engineVersion !== CURRENT_ENGINE_VERSION;
      const loaded = await maybeUpgradeBookToV3(rawLoaded);
      if (wasLegacy) setSavedBooks(listSavedBooksMeta());
      setActiveBookId(id);
      setBook(loaded);
      loadAndMigrateSrs(loaded);
      setSelectedFamilyId(null);
      setExploreStack([]);
      setReturnAnchor(null);
      setStandaloneFocusWord(null);
      setTab('dashboard');
      showToast(
        'success',
        wasLegacy
          ? `已切换至「${loaded.meta.bookName}」并自动升级为 v3.0 五级构词剖析（原有进度已保留）`
          : `已切换至词书「${loaded.meta.bookName}」`
      );
    } else {
      showToast('error', '未在本地存储中找到该词书数据，请重新导入 Excel');
    }
  };

  const handleDeleteBook = async (id: string) => {
    await deleteBookFromLibrary(id);
    setSavedBooks(listSavedBooksMeta());
    if (book?.meta.bookId === id) {
      setExploreStack([]);
      setReturnAnchor(null);
      setSelectedFamilyId(null);
      if (preloaded) {
        setBook(preloaded);
        loadAndMigrateSrs(preloaded);
      } else {
        try {
          const builtin = await fetchDefaultBuiltinBook();
          setBook(builtin);
          loadAndMigrateSrs(builtin);
        } catch {
          setBook(null);
          setSrsMap({});
        }
      }
    }
    showToast('success', '已删除该词书及其本地学习记录');
  };

  const handleToggleAccent = useCallback(() => {
    setSettings((s) => ({ ...s, accent: s.accent === 'en-US' ? 'en-GB' : 'en-US' }));
  }, []);

  const handleExportHtml = async (includeProgress = false) => {
    if (!book || exportingHtml) return;
    setExportingHtml(true);
    try {
      const progressBundle: OfflineProgressBundle | undefined = includeProgress
        ? { srsMap, notesMap, journalNotes, activityLog }
        : undefined;
      await exportCurrentBookAsHtml(book, book.meta.bookName, progressBundle);
      showToast(
        'success',
        includeProgress
          ? `已导出含当前进度与笔记的离线文件「${book.meta.bookName}_词源工坊.html」`
          : `已导出独立离线文件「${book.meta.bookName}_词源工坊.html」`
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '导出离线 HTML 失败');
    } finally {
      setExportingHtml(false);
    }
  };

  const handleImportProgressJson = (txt: string) => {
    if (!book) return;
    try {
      const { records, count, notes, journal, activity } = parseProgressBackup(txt);
      const { map: migratedRecords } = migrateLegacySrsMap(records, book.words);
      updateSrs({ ...srsMap, ...migratedRecords });
      const noteCount = Object.keys(notes).length;
      if (noteCount > 0) {
        const nextNotes = { ...notesMap, ...notes };
        setNotesMap(nextNotes);
        saveNotesMap(bookKey, nextNotes);
      }
      if (journal.length > 0) {
        const mergedMap = new Map(journalNotes.map((n) => [n.id, n]));
        for (const item of journal) {
          const cur = mergedMap.get(item.id);
          if (!cur || item.updatedAt > cur.updatedAt) mergedMap.set(item.id, item);
        }
        const mergedJournal = Array.from(mergedMap.values()).sort((a, b) => b.updatedAt - a.updatedAt);
        setJournalNotes(mergedJournal);
        saveJournalNotes(bookKey, mergedJournal);
      }
      if (Object.keys(activity).length > 0) {
        const mergedLog: ActivityLog = { ...activityLog };
        for (const [day, val] of Object.entries(activity)) {
          const cur = mergedLog[day] || { reviewed: 0, mastered: 0 };
          mergedLog[day] = {
            reviewed: Math.max(cur.reviewed, val.reviewed),
            mastered: Math.max(cur.mastered, val.mastered),
          };
        }
        setActivityLog(mergedLog);
        saveActivityLog(mergedLog);
      }
      showToast(
        'success',
        `已成功导入 ${count} 条掌握进度${noteCount > 0 ? `、${noteCount} 条单词助记` : ''}${
          journal.length > 0 ? `、${journal.length} 篇专题笔记` : ''
        }`
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '进度 JSON 导入失败');
    }
  };

  const handleStartPractice = (scope: PracticeScope) => {
    setReturnAnchor(null);
    setExploreStack([]);
    setPracticeScope(scope);
    setTab('practice');
  };

  const handleJumpToPhoneme = (phonemeId: string) => {
    captureReturnAnchor('phonetics');
    setExploreStack([]);
    setInitialPhonemeId(phonemeId);
    setTab('phonetics');
  };

  const handleJumpToJournal = (journalId: string) => {
    captureReturnAnchor('notebook');
    setExploreStack([]);
    setInitialJournalId(journalId);
    setTab('notebook');
  };

  const handleJumpToFamily = (familyId: string, focusWord?: string) => {
    captureReturnAnchor('derivatives', familyId);
    setExploreStack([]);
    setSelectedFamilyId(familyId);
    setFamilyFocusWord(focusWord || null);
    setTab('derivatives');
  };

  const handleJumpStandalone = (focusWord?: string) => {
    captureReturnAnchor('standalone');
    setExploreStack([]);
    setStandaloneFocusWord(focusWord || null);
    setTab('standalone');
  };

  const isOverlayOpen =
    searchOpen || shortcutsOpen || mobileMoreOpen || Boolean(activeMorphemeId) || Boolean(spotlightWordId) || settingsOpen;

  if (bootLoading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 p-6 text-center">
        <Loader2 className="w-8 h-8 text-amber-600 animate-spin" />
        <div className="font-bold text-base">正在加载词源工坊 · RootCraft...</div>
        <p className="text-xs rc-muted">首次加载内置词书，纯本地离线运行</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col lg:flex-row">
      {/* Desktop Left Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 rc-card border-r z-30">
        <div className="p-5 border-b rc-border">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-600 text-white font-word font-bold text-lg flex items-center justify-center shadow-sm">
              R
            </div>
            <div className="min-w-0">
              <div className="font-bold text-base tracking-tight">词源工坊 · RootCraft</div>
              <div className="text-[11px] rc-muted truncate">派生词自动化剖析系统</div>
            </div>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = tab === item.key;
            const disabled = !book && item.key !== 'import';
            return (
              <button
                key={item.key}
                disabled={disabled}
                onClick={() => handleSelectNavTab(item.key)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors duration-100 ${
                  disabled
                    ? 'opacity-40 cursor-not-allowed text-stone-400'
                    : active
                    ? 'bg-amber-600 text-white shadow-sm cursor-pointer'
                    : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100 hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t rc-border space-y-2.5">
          <div className="text-[11px] rc-muted truncate">
            当前词书：<strong className="text-current">{book ? book.meta.bookName : '尚未导入'}</strong>
          </div>
          <button
            disabled={!book || exportingHtml}
            onClick={() => void handleExportHtml()}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold rc-subtle border rc-border hover:border-amber-500 transition-colors cursor-pointer disabled:opacity-50"
          >
            {exportingHtml ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
            {exportingHtml ? '正在打包离线 HTML...' : '导出离线单文件 HTML'}
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 lg:pl-64 flex flex-col min-h-screen pb-16 lg:pb-0">
        {/* Top Bar */}
        <header className="sticky top-0 z-20 rc-glass-header px-3 sm:px-4 md:px-6 py-3 flex items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2 lg:hidden min-w-0 max-w-[130px] sm:max-w-[190px] shrink-0">
            <div className="w-7 h-7 rounded-lg bg-amber-600 text-white font-word font-bold text-sm flex items-center justify-center shrink-0">
              R
            </div>
            <span className="font-bold text-sm truncate">{book ? book.meta.bookName : '词源工坊'}</span>
          </div>

          <button
            disabled={!book}
            onClick={() => setSearchOpen(true)}
            className="flex-1 min-w-0 max-w-md flex items-center justify-between gap-2 px-3 py-2 rounded-xl rc-subtle border rc-border text-xs rc-muted hover:border-amber-500 transition-colors cursor-pointer disabled:opacity-40"
          >
            <span className="inline-flex items-center gap-2 truncate">
              <Search className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">搜单词、释义、音标或笔记...</span>
            </span>
            <kbd className="hidden sm:inline-block px-1.5 py-0.5 rounded bg-black/5 dark:bg-white/10 font-mono text-[10px] shrink-0">
              Ctrl K
            </kbd>
          </button>

          <div ref={settingsRef} className="flex items-center gap-1.5 sm:gap-2 relative shrink-0">
            <button
              type="button"
              onClick={() => setShortcutsOpen(true)}
              className="hidden sm:inline-flex p-2 rounded-xl rc-subtle border rc-border hover:border-amber-500 transition-colors cursor-pointer shrink-0"
              title="键盘快捷键速查表 (?)"
              aria-label="键盘快捷键速查表"
            >
              <Keyboard className="w-4 h-4" />
            </button>
            <button
              onClick={() => setSettingsOpen((v) => !v)}
              className="p-2 rounded-xl rc-subtle border rc-border hover:border-amber-500 transition-colors cursor-pointer shrink-0"
              title="学习偏好设置"
              aria-expanded={settingsOpen}
            >
              <SlidersHorizontal className="w-4 h-4" />
            </button>
            <button
              onClick={() => setSettings((s) => ({ ...s, theme: s.theme === 'paper' ? 'dark' : 'paper' }))}
              className="p-2 rounded-xl rc-subtle border rc-border hover:border-amber-500 transition-colors cursor-pointer shrink-0"
              title={settings.theme === 'paper' ? '切换到深色夜间模式' : '切换到暖纸护眼模式'}
            >
              {settings.theme === 'paper' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4 text-amber-400" />}
            </button>

            {settingsOpen && (
              <div className="absolute right-0 top-12 w-72 rc-card rounded-2xl shadow-xl p-4 space-y-3.5 z-40">
                <div className="font-bold text-sm border-b rc-border pb-2">学习偏好设置</div>
                <label className="flex items-start justify-between gap-3 text-xs cursor-pointer">
                  <div>
                    <div className="font-semibold">单根可拆词留在派生区</div>
                    <div className="rc-muted text-[11px] mt-0.5">关闭后，单根词自动并入「其他独立词」</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.singleRootInDerivative}
                    onChange={(e) => setSettings((s) => ({ ...s, singleRootInDerivative: e.target.checked }))}
                    className="accent-amber-600 mt-1"
                  />
                </label>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold">朗读口音</span>
                  <div className="inline-flex rounded-lg border rc-border overflow-hidden">
                    {(['en-US', 'en-GB'] as const).map((ac) => (
                      <button
                        key={ac}
                        onClick={() => setSettings((s) => ({ ...s, accent: ac }))}
                        className={`px-2.5 py-1 cursor-pointer ${
                          settings.accent === ac ? 'bg-amber-600 text-white' : 'rc-subtle rc-muted'
                        }`}
                      >
                        {ac === 'en-US' ? '美音' : '英音'}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold">朗读语速</span>
                  <select
                    value={settings.speechRate}
                    onChange={(e) => setSettings((s) => ({ ...s, speechRate: Number(e.target.value) }))}
                    className="px-2 py-1 rounded-lg rc-subtle border rc-border text-xs"
                  >
                    <option value={0.75}>0.75x 慢速</option>
                    <option value={0.95}>0.95x 标准</option>
                    <option value={1.15}>1.15x 较快</option>
                  </select>
                </div>
              </div>
            )}
          </div>
        </header>

        {/* Sticky Return-to-Origin Bar (stays reachable even when scrolling a long detour page) */}
        {returnAnchor && (
          <div className="sticky top-[61px] z-[19] px-4 md:px-6 pt-2.5 bg-[var(--rc-bg)]">
            <div className="max-w-7xl mx-auto rounded-2xl bg-amber-50 dark:bg-amber-950/90 border border-amber-300 dark:border-amber-700/80 px-4 py-2.5 shadow-sm flex flex-wrap items-center justify-between gap-2 rc-animate-pop">
              <div className="flex items-center gap-2 text-sm min-w-0">
                <CornerUpLeft className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <span className="truncate">
                  正在延伸查阅 — 随时可返回刚才的{' '}
                  <strong className="text-amber-800 dark:text-amber-200">
                    {returnAnchor.tabLabel}
                    {returnAnchor.spotlightWordLabel ? ` · ${returnAnchor.spotlightWordLabel}` : ''}
                  </strong>
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={handleReturnToAnchor}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-amber-600 text-white hover:bg-amber-700 transition-colors cursor-pointer"
                >
                  <CornerUpLeft className="w-3.5 h-3.5" />
                  一键返回原学习处
                </button>
                <button
                  type="button"
                  onClick={() => setReturnAnchor(null)}
                  className="p-1.5 rounded-lg rc-muted hover:text-current cursor-pointer"
                  title="关闭返回提示"
                  aria-label="关闭返回提示"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Page Content */}
        <main className="flex-1 max-w-7xl w-full mx-auto px-4 md:px-6 pt-6 pb-[calc(5.75rem+env(safe-area-inset-bottom))] lg:pb-10">

          {bootError && !book && (
            <div className="mb-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 p-4 text-sm text-amber-900 dark:text-amber-200">
              {bootError} — 您可以直接在下方拖入任意两列 Excel (`.xlsx`) 或 `.csv` 词表开始学习。
            </div>
          )}

          {book && tab === 'dashboard' && (
            <div className="rc-page-enter">
              <Dashboard
                book={book}
                srsMap={srsMap}
                notesMap={notesMap}
                journalNotes={journalNotes}
                settings={settings}
                exportingHtml={exportingHtml}
                onNavigate={handleSelectNavTab}
                onStartPractice={handleStartPractice}
                onSelectMorpheme={handleOpenMorpheme}
                onJumpToFamily={handleJumpToFamily}
                onExportHtml={() => void handleExportHtml(false)}
              />
            </div>
          )}

          {book && (tab === 'phonetics' || returnAnchor?.tab === 'phonetics') && (
            <div className={tab === 'phonetics' ? 'rc-page-enter' : 'hidden'}>
              <PhoneticsStudio
                key={bookKey}
                book={book}
                srsMap={srsMap}
                settings={settings}
                isOverlayOpen={isOverlayOpen || tab !== 'phonetics'}
                initialPhonemeId={initialPhonemeId}
                onClearInitialPhoneme={() => setInitialPhonemeId(null)}
                onToggleMastered={handleToggleMorphemeMastered}
                onSelectWord={handleOpenSpotlight}
              />
            </div>
          )}

          {book && (tab === 'morphemes' || returnAnchor?.tab === 'morphemes') && (
            <div className={tab === 'morphemes' ? 'rc-page-enter' : 'hidden'}>
              <MorphemeVault
                key={bookKey}
                morphemes={book.morphemes}
                wordsById={wordsById}
                srsMap={srsMap}
                isOverlayOpen={isOverlayOpen || tab !== 'morphemes'}
                onSelectMorpheme={handleOpenMorpheme}
                onSelectWord={handleOpenSpotlight}
                onToggleMastered={handleToggleMorphemeMastered}
              />
            </div>
          )}

          {book && (tab === 'derivatives' || returnAnchor?.tab === 'derivatives') && (
            <div className={tab === 'derivatives' ? 'rc-page-enter' : 'hidden'}>
              <FamilyStudio
                key={bookKey}
                families={book.families}
                wordsById={wordsById}
                srsMap={srsMap}
                notesMap={notesMap}
                settings={settings}
                selectedFamilyId={selectedFamilyId}
                focusWord={familyFocusWord}
                resetFilterSignal={filterResetTick}
                onClearFocusWord={() => setFamilyFocusWord(null)}
                onSelectFamilyId={setSelectedFamilyId}
                onSelectMorpheme={handleOpenMorpheme}
                onSelectWord={handleOpenSpotlight}
                onToggleMastered={handleToggleWordMastered}
                onToggleStar={handleToggleStar}
                onToggleMask={() => setSettings((s) => ({ ...s, maskChinese: !s.maskChinese }))}
                onToggleAccent={handleToggleAccent}
              />
            </div>
          )}

          {book && (tab === 'standalone' || returnAnchor?.tab === 'standalone') && (
            <div className={tab === 'standalone' ? 'rc-page-enter' : 'hidden'}>
              <StandaloneStudio
                key={bookKey}
                words={effectiveStandaloneWords}
                wordsById={wordsById}
                srsMap={srsMap}
                notesMap={notesMap}
                settings={settings}
                isOverlayOpen={isOverlayOpen || tab !== 'standalone'}
                focusWord={standaloneFocusWord}
                onClearFocusWord={() => setStandaloneFocusWord(null)}
                onSelectMorpheme={handleOpenMorpheme}
                onSelectWord={handleOpenSpotlight}
                onRateWord={handleRateWord}
                onRestoreWordSrs={handleRestoreWordSrs}
                onToggleMastered={handleToggleWordMastered}
                onToggleStar={handleToggleStar}
                onToggleMask={() => setSettings((s) => ({ ...s, maskChinese: !s.maskChinese }))}
                onToggleAccent={handleToggleAccent}
              />
            </div>
          )}

          {book && (tab === 'notebook' || returnAnchor?.tab === 'notebook') && (
            <div className={tab === 'notebook' ? 'rc-page-enter' : 'hidden'}>
              <NotebookStudio
                key={bookKey}
                book={book}
                wordsById={wordsById}
                srsMap={srsMap}
                notesMap={notesMap}
                journalNotes={journalNotes}
                activityLog={activityLog}
                settings={settings}
                initialJournalId={initialJournalId}
                onClearInitialJournal={() => setInitialJournalId(null)}
                onSaveJournalNotes={handleSaveJournalNotes}
                onSaveWordNote={handleSaveNote}
                onToggleMastered={handleToggleWordMastered}
                onToggleStar={handleToggleStar}
                onSelectWord={handleOpenSpotlight}
                onJumpToPhoneme={handleJumpToPhoneme}
                onStartPractice={handleStartPractice}
              />
            </div>
          )}

          {book && (tab === 'practice' || returnAnchor?.tab === 'practice') && (
            <div className={tab === 'practice' ? 'rc-page-enter' : 'hidden'}>
              <PracticeArena
                key={bookKey}
                book={book}
                srsMap={srsMap}
                notesMap={notesMap}
                settings={settings}
                initialScope={practiceScope}
                isOverlayOpen={isOverlayOpen || tab !== 'practice'}
                onRateWord={handleRateWord}
                onRestoreWordSrs={handleRestoreWordSrs}
                onToggleStar={handleToggleStar}
                onSelectMorpheme={handleOpenMorpheme}
                onSelectWord={handleOpenSpotlight}
                onExtractToNotebook={handleExtractWordToNotebook}
                onToggleAutoSpeakSpell={() => setSettings((s) => ({ ...s, autoSpeakSpell: !s.autoSpeakSpell }))}
              />
            </div>
          )}

          {(tab === 'import' || !book) && (
            <div className="rc-page-enter">
              <ExcelImporter
                currentBook={book}
                savedBooks={savedBooks}
                srsMap={srsMap}
                notesMap={notesMap}
                journalNotes={journalNotes}
                activityLog={activityLog}
                exportingHtml={exportingHtml}
                onBookAnalyzed={handleBookAnalyzed}
                onSwitchBook={handleSwitchBook}
                onDeleteBook={handleDeleteBook}
                onExportHtml={(includeProgress) => void handleExportHtml(includeProgress)}
                onImportProgressJson={handleImportProgressJson}
              />
            </div>
          )}
        </main>
      </div>

      {/* Mobile More Drawer (2x2 clean sheet for secondary modules) */}
      {mobileMoreOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="全部学习栏目"
          className="lg:hidden fixed inset-0 z-40 bg-black/45 flex flex-col justify-end"
          onClick={() => setMobileMoreOpen(false)}
        >
          <div
            className="rc-card rounded-t-3xl border-t px-5 pt-3 pb-6 space-y-4 rc-animate-pop"
            style={{ paddingBottom: 'max(1.5rem, env(safe-area-inset-bottom))' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1 rounded-full bg-stone-300 dark:bg-slate-600 mx-auto" />
            <div className="flex items-center justify-between">
              <div className="font-bold text-base">更多学习工具</div>
              <button
                type="button"
                onClick={() => setMobileMoreOpen(false)}
                className="p-1.5 rounded-lg rc-muted hover:text-current cursor-pointer"
                aria-label="关闭菜单"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              {MOBILE_MORE_META.map((meta) => {
                const nav = NAV_ITEMS.find((i) => i.key === meta.key)!;
                const Icon = nav.icon;
                const active = tab === nav.key;
                const disabled = !book && nav.key !== 'import';
                return (
                  <button
                    key={nav.key}
                    type="button"
                    disabled={disabled}
                    onClick={() => handleSelectNavTab(nav.key)}
                    className={`text-left p-3.5 rounded-2xl border transition-colors flex flex-col gap-2 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                      active
                        ? 'border-amber-500 bg-amber-50/75 dark:bg-amber-950/40'
                        : 'rc-subtle rc-border hover:border-amber-500'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className={`w-9 h-9 rounded-xl flex items-center justify-center ${meta.iconBg}`}>
                        <Icon className="w-4 h-4" />
                      </span>
                      {active && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-600 text-white">
                          当前
                        </span>
                      )}
                    </div>
                    <div>
                      <div className="font-bold text-sm">{nav.label}</div>
                      <div className="text-[11px] rc-muted mt-0.5">{meta.desc}</div>
                    </div>
                  </button>
                );
              })}
            </div>

            {book && (
              <button
                type="button"
                disabled={exportingHtml}
                onClick={() => {
                  setMobileMoreOpen(false);
                  void handleExportHtml();
                }}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold rc-subtle border rc-border hover:border-amber-500 transition-colors cursor-pointer disabled:opacity-50"
              >
                {exportingHtml ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                {exportingHtml ? '正在打包离线 HTML...' : `导出「${book.meta.bookName}」离线单文件`}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Mobile Bottom Nav (Clean 5-slot zero-overflow native bar) */}
      <nav
        aria-label="移动端主导航"
        className="lg:hidden fixed bottom-0 inset-x-0 rc-card border-t z-30 grid grid-cols-5"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        {MOBILE_PRIMARY_KEYS.map((key) => {
          const item = NAV_ITEMS.find((i) => i.key === key)!;
          const Icon = item.icon;
          const active = tab === item.key && !mobileMoreOpen;
          const disabled = !book;
          return (
            <button
              key={item.key}
              type="button"
              disabled={disabled}
              onClick={() => handleSelectNavTab(item.key)}
              className={`relative py-2 px-1 flex flex-col items-center justify-center gap-1 text-[11px] transition-colors ${
                disabled
                  ? 'opacity-40 cursor-not-allowed'
                  : active
                  ? 'text-amber-600 dark:text-amber-400 font-bold cursor-pointer'
                  : 'rc-muted cursor-pointer'
              }`}
            >
              {active && <span className="absolute top-0 w-6 h-0.5 rounded-full bg-amber-500" />}
              <Icon className="w-[18px] h-[18px]" />
              <span className="leading-none">{item.short}</span>
            </button>
          );
        })}

        {(() => {
          const activeMoreNav = MOBILE_MORE_META.some((m) => m.key === tab)
            ? NAV_ITEMS.find((i) => i.key === tab)
            : null;
          const MoreIcon = activeMoreNav ? activeMoreNav.icon : LayoutGrid;
          const isMoreActive = Boolean(activeMoreNav) || mobileMoreOpen;
          return (
            <button
              type="button"
              onClick={() => setMobileMoreOpen((v) => !v)}
              aria-expanded={mobileMoreOpen}
              className={`relative py-2 px-1 flex flex-col items-center justify-center gap-1 text-[11px] transition-colors cursor-pointer ${
                isMoreActive ? 'text-amber-600 dark:text-amber-400 font-bold' : 'rc-muted'
              }`}
            >
              {isMoreActive && <span className="absolute top-0 w-6 h-0.5 rounded-full bg-amber-500" />}
              <MoreIcon className="w-[18px] h-[18px]" />
              <span className="leading-none">{activeMoreNav ? `${activeMoreNav.short} ▾` : '更多'}</span>
            </button>
          );
        })()}
      </nav>

      {/* Word Spotlight Zoom Modal */}
      <WordSpotlightModal
        word={spotlightWordId ? wordsById.get(spotlightWordId) || null : null}
        contextWordIds={spotlightContextIds}
        wordsById={wordsById}
        familiesById={familiesById}
        srsMap={srsMap}
        notesMap={notesMap}
        settings={settings}
        morphemeDrawerOpen={Boolean(activeMorphemeId)}
        exploreTrail={exploreStack}
        onExploreBack={handleExploreBack}
        onExploreJump={handleExploreJump}
        onClose={handleCloseExplore}
        onSelectWord={handleOpenSpotlight}
        onCycleWord={handleCycleSpotlightWord}
        onSelectMorpheme={handleOpenMorpheme}
        onJumpToPhoneme={handleJumpToPhoneme}
        onToggleMastered={handleToggleWordMastered}
        onToggleStar={handleToggleStar}
        onSaveNote={handleSaveNote}
        onExtractToNotebook={handleExtractWordToNotebook}
        onJumpToFamily={handleJumpToFamily}
      />

      {/* Slide-over Morpheme Drawer */}
      <MorphemeDrawer
        morpheme={activeMorphemeId ? morphemesById.get(activeMorphemeId) || null : null}
        linkedFamily={activeMorphemeId ? familiesById.get(activeMorphemeId) || null : null}
        wordsById={wordsById}
        srsMap={srsMap}
        accent={settings.accent}
        speechRate={settings.speechRate}
        exploreTrail={exploreStack}
        onExploreBack={handleExploreBack}
        onExploreJump={handleExploreJump}
        onClose={handleCloseExplore}
        onSelectMorpheme={handleOpenMorpheme}
        onSelectWord={handleOpenSpotlight}
        onToggleMorphemeMastered={handleToggleMorphemeMastered}
        onJumpToFamily={handleJumpToFamily}
      />

      {/* Global Ctrl+K Search */}
      {book && (
        <CommandSearch
          open={searchOpen}
          book={book}
          notesMap={notesMap}
          journalNotes={journalNotes}
          singleRootInDerivative={settings.singleRootInDerivative}
          onClose={() => setSearchOpen(false)}
          onSelectMorpheme={handleOpenMorpheme}
          onSelectWord={handleOpenSpotlight}
          onJumpToPhoneme={handleJumpToPhoneme}
          onJumpToJournal={handleJumpToJournal}
          onJumpToFamily={handleJumpToFamily}
          onJumpStandalone={handleJumpStandalone}
        />
      )}

      {/* Keyboard Shortcuts Cheat Sheet */}
      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

      {/* Back to Top Floating Pill */}
      {showBackToTop && (
        <button
          type="button"
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] lg:bottom-6 left-4 lg:left-72 z-30 inline-flex items-center gap-1.5 px-3 py-2 rounded-full rc-card shadow-lg text-xs font-semibold hover:border-amber-500 transition-colors rc-animate-pop cursor-pointer"
          title="回到页面顶部"
          aria-label="回到页面顶部"
        >
          <ArrowUp className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
          <span className="hidden sm:inline">回到顶部</span>
        </button>
      )}

      {/* Global Toast Feedback */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] lg:bottom-6 right-4 z-50 max-w-sm rounded-xl px-4 py-3 shadow-xl border text-xs font-medium flex items-center gap-2 ${
            toast.kind === 'success'
              ? 'bg-emerald-50 text-emerald-900 border-emerald-200 dark:bg-emerald-950 dark:text-emerald-200 dark:border-emerald-800'
              : 'bg-rose-50 text-rose-900 border-rose-200 dark:bg-rose-950 dark:text-rose-200 dark:border-rose-800'
          }`}
        >
          {toast.kind === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
          )}
          <span className="leading-relaxed">{toast.text}</span>
        </div>
      )}
    </div>
  );
}
