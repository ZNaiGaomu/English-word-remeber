import type {
  ActivityLog,
  AnalyzedBook,
  NotebookCategory,
  NotebookEntry,
  SrsRecord,
  UserSettings,
  WordEntry,
} from '../engine/types';

const SETTINGS_KEY = 'rootcraft_settings_v1';
const BOOKS_META_KEY = 'rootcraft_books_meta_v1';
const PROGRESS_PREFIX = 'rootcraft_srs_v1_';
const NOTES_PREFIX = 'rootcraft_notes_v1_';
const JOURNAL_PREFIX = 'rootcraft_journal_v1_';
const ACTIVITY_KEY = 'rootcraft_activity_v1';
const ACTIVE_BOOK_KEY = 'rootcraft_active_book_v1';
const DB_NAME = 'RootCraftDB';
const STORE_BOOKS = 'books';
const MAX_SAVED_BOOKS = 20;

let storageErrorHandler: ((msg: string) => void) | null = null;
let lastStorageErrorAt = 0;

export function registerStorageErrorHandler(cb: ((msg: string) => void) | null): void {
  storageErrorHandler = cb;
}

function safeSetLocalStorage(key: string, value: string, label: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    const now = Date.now();
    if (storageErrorHandler && now - lastStorageErrorAt > 8000) {
      lastStorageErrorAt = now;
      storageErrorHandler(`浏览器本地存储空间不足，保存${label}失败！建议先在「导入与导出」页备份进度 JSON 或清理旧词书。`);
    }
    return false;
  }
}

export const DEFAULT_SETTINGS: UserSettings = {
  theme: 'paper',
  singleRootInDerivative: true,
  maskChinese: false,
  accent: 'en-US',
  speechRate: 0.95,
  dailyGoal: 30,
  autoSpeakSpell: true,
};

export function loadSettings(): UserSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(s: UserSettings): void {
  safeSetLocalStorage(SETTINGS_KEY, JSON.stringify(s), '偏好设置');
}

export function loadSrsMap(bookKey: string): Record<string, SrsRecord> {
  try {
    const raw = localStorage.getItem(PROGRESS_PREFIX + bookKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return sanitizeSrsMap(parsed).records;
  } catch {
    return {};
  }
}

export function saveSrsMap(bookKey: string, map: Record<string, SrsRecord>): void {
  safeSetLocalStorage(PROGRESS_PREFIX + bookKey, JSON.stringify(map), '学习进度');
}

export function loadNotesMap(bookKey: string): Record<string, string> {
  try {
    const raw = localStorage.getItem(NOTES_PREFIX + bookKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string' && v.trim()) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

export function saveNotesMap(bookKey: string, map: Record<string, string>): void {
  safeSetLocalStorage(NOTES_PREFIX + bookKey, JSON.stringify(map), '单词助记');
}

const VALID_NOTEBOOK_CATEGORIES = new Set<NotebookCategory>([
  'root_law',
  'confusable',
  'sentence',
  'phonetics',
  'review',
  'general',
]);

export function sanitizeJournalNotes(input: unknown): NotebookEntry[] {
  if (!Array.isArray(input)) return [];
  const out: NotebookEntry[] = [];
  const seen = new Set<string>();
  for (const raw of input) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const r = raw as Record<string, unknown>;
    const id = typeof r.id === 'string' && r.id.trim() ? r.id.trim() : `nb_${Date.now()}_${out.length}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const title = typeof r.title === 'string' ? r.title.slice(0, 140) : '未命名笔记';
    const content = typeof r.content === 'string' ? r.content.slice(0, 30000) : '';
    const cat: NotebookCategory =
      typeof r.category === 'string' && VALID_NOTEBOOK_CATEGORIES.has(r.category as NotebookCategory)
        ? (r.category as NotebookCategory)
        : 'general';
    const linkedWordIds = Array.isArray(r.linkedWordIds)
      ? Array.from(new Set(r.linkedWordIds.filter((x): x is string => typeof x === 'string' && x.length > 0))).slice(0, 60)
      : [];
    const now = Date.now();
    const createdAt = typeof r.createdAt === 'number' && Number.isFinite(r.createdAt) ? r.createdAt : now;
    const updatedAt = typeof r.updatedAt === 'number' && Number.isFinite(r.updatedAt) ? r.updatedAt : createdAt;
    out.push({
      id,
      title,
      content,
      category: cat,
      pinned: Boolean(r.pinned),
      linkedWordIds,
      createdAt,
      updatedAt,
    });
  }
  return out;
}

export function loadJournalNotes(bookKey: string): NotebookEntry[] {
  try {
    const raw = localStorage.getItem(JOURNAL_PREFIX + bookKey);
    if (!raw) return [];
    return sanitizeJournalNotes(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function saveJournalNotes(bookKey: string, list: NotebookEntry[]): void {
  safeSetLocalStorage(JOURNAL_PREFIX + bookKey, JSON.stringify(list), '学习笔记本');
}

export function buildNotebookMarkdownExport(
  bookName: string,
  journal: NotebookEntry[],
  notesMap: Record<string, string>,
  wordsById: Map<string, WordEntry>,
  srsMap: Record<string, SrsRecord>
): string {
  const lines: string[] = [];
  const today = getLocalDateKey();
  lines.push(`# ${bookName} · 学习笔记本讲义`);
  lines.push(`> 导出日期：${today} · 由 词源工坊 RootCraft 纯离线生成`);
  lines.push('');

  if (journal.length > 0) {
    lines.push(`## 一、专题笔记（共 ${journal.length} 篇）`);
    lines.push('');
    const sorted = [...journal].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);
    for (const entry of sorted) {
      lines.push(`### ${entry.pinned ? '📌 ' : ''}${entry.title || '未命名笔记'}`);
      if (entry.linkedWordIds.length > 0) {
        const linked = entry.linkedWordIds
          .map((id) => wordsById.get(id))
          .filter((w): w is WordEntry => Boolean(w))
          .map((w) => `\`${w.word}\` (${w.definition})`);
        if (linked.length > 0) {
          lines.push(`**关联词条**：${linked.join(' · ')}`);
          lines.push('');
        }
      }
      lines.push(entry.content.trim() || '（暂无正文）');
      lines.push('');
    }
  }

  const wordNotes = Object.entries(notesMap)
    .map(([id, text]) => ({ word: wordsById.get(id), text: text.trim() }))
    .filter((x): x is { word: WordEntry; text: string } => Boolean(x.word && x.text));

  if (wordNotes.length > 0) {
    lines.push(`## 二、单词专属助记（共 ${wordNotes.length} 词）`);
    lines.push('');
    lines.push('| 单词 | 音标 | 释义 | 我的助记 |');
    lines.push('| --- | --- | --- | --- |');
    for (const { word, text } of wordNotes) {
      const safeDef = word.definition.replace(/\|/g, '\\|');
      const safeNote = text.replace(/\r?\n/g, ' ').replace(/\|/g, '\\|');
      lines.push(`| **${word.word}** | /${word.ipa || ''}/ | ${safeDef} | ${safeNote} |`);
    }
    lines.push('');
  }

  const hardWords = Array.from(wordsById.values())
    .map((w) => ({ w, rec: srsMap[w.id] }))
    .filter((x) => x.rec && (x.rec.lapses > 0 || x.rec.starred))
    .sort((a, b) => (b.rec!.lapses || 0) - (a.rec!.lapses || 0));

  if (hardWords.length > 0) {
    lines.push(`## 三、顽固错词与标星清单（共 ${hardWords.length} 词）`);
    lines.push('');
    for (const { w, rec } of hardWords) {
      const tags: string[] = [];
      if (rec!.starred) tags.push('⭐标星');
      if (rec!.lapses > 0) tags.push(`忘过${rec!.lapses}次`);
      const extra = notesMap[w.id] ? ` — 笔记：${notesMap[w.id].replace(/\r?\n/g, ' ')}` : '';
      lines.push(`- **${w.word}** \`/${w.ipa || ''}/\`（${tags.join(' / ')}）：${w.definition}${extra}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

export function getLocalDateKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function loadActivityLog(): ActivityLog {
  try {
    const raw = localStorage.getItem(ACTIVITY_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: ActivityLog = {};
    for (const [day, entry] of Object.entries(parsed as Record<string, unknown>)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !entry || typeof entry !== 'object') continue;
      const e = entry as Record<string, unknown>;
      out[day] = {
        reviewed: typeof e.reviewed === 'number' && Number.isFinite(e.reviewed) ? Math.max(0, Math.floor(e.reviewed)) : 0,
        mastered: typeof e.mastered === 'number' && Number.isFinite(e.mastered) ? Math.max(0, Math.floor(e.mastered)) : 0,
      };
    }
    return out;
  } catch {
    return {};
  }
}

export function saveActivityLog(log: ActivityLog): void {
  const keys = Object.keys(log).sort().slice(-120);
  const trimmed: ActivityLog = {};
  for (const k of keys) trimmed[k] = log[k];
  safeSetLocalStorage(ACTIVITY_KEY, JSON.stringify(trimmed), '复习记录');
}

export function recordStudyActivity(prev: ActivityLog, deltaReviewed: number, deltaMastered: number): ActivityLog {
  const today = getLocalDateKey();
  const cur = prev[today] || { reviewed: 0, mastered: 0 };
  const next: ActivityLog = {
    ...prev,
    [today]: {
      reviewed: Math.max(0, cur.reviewed + deltaReviewed),
      mastered: Math.max(0, cur.mastered + deltaMastered),
    },
  };
  saveActivityLog(next);
  return next;
}

export function computeStudyStreak(log: ActivityLog, todayDate = new Date()): number {
  let streak = 0;
  const cursor = new Date(todayDate.getFullYear(), todayDate.getMonth(), todayDate.getDate());
  // If user hasn't studied yet today, still check yesterday so streak doesn't look prematurely broken
  const todayKey = getLocalDateKey(cursor);
  if (!log[todayKey] || (log[todayKey].reviewed <= 0 && log[todayKey].mastered <= 0)) {
    cursor.setDate(cursor.getDate() - 1);
  }
  for (let i = 0; i < 365; i++) {
    const key = getLocalDateKey(cursor);
    const entry = log[key];
    if (entry && (entry.reviewed > 0 || entry.mastered > 0)) {
      streak += 1;
      cursor.setDate(cursor.getDate() - 1);
    } else {
      break;
    }
  }
  return streak;
}

export interface ProgressBackupBundle {
  version: 2;
  exportedAt: string;
  bookName?: string;
  srs: Record<string, SrsRecord>;
  notes?: Record<string, string>;
  journal?: NotebookEntry[];
  activity?: ActivityLog;
}

export function buildProgressBackupJson(
  srs: Record<string, SrsRecord>,
  notes: Record<string, string>,
  activity: ActivityLog,
  bookName?: string,
  journal: NotebookEntry[] = []
): string {
  const bundle: ProgressBackupBundle = {
    version: 2,
    exportedAt: new Date().toISOString(),
    bookName,
    srs,
    notes,
    journal,
    activity,
  };
  return JSON.stringify(bundle, null, 2);
}

export function parseProgressBackup(jsonText: string): {
  records: Record<string, SrsRecord>;
  count: number;
  notes: Record<string, string>;
  journal: NotebookEntry[];
  activity: ActivityLog;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('JSON 解析失败，请确认导入的是有效的学习进度备份文件');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('进度文件格式不正确：顶层应为 JSON 对象');
  }

  const obj = parsed as Record<string, unknown>;
  // v2 unified bundle format
  if (obj.version === 2 && obj.srs && typeof obj.srs === 'object') {
    const srsRes = sanitizeSrsMap(obj.srs);
    const notes: Record<string, string> = {};
    if (obj.notes && typeof obj.notes === 'object' && !Array.isArray(obj.notes)) {
      for (const [k, v] of Object.entries(obj.notes as Record<string, unknown>)) {
        if (typeof v === 'string' && v.trim()) notes[k] = v;
      }
    }
    const journal = sanitizeJournalNotes(obj.journal);
    const activity: ActivityLog = {};
    if (obj.activity && typeof obj.activity === 'object' && !Array.isArray(obj.activity)) {
      for (const [day, val] of Object.entries(obj.activity as Record<string, unknown>)) {
        if (/^\d{4}-\d{2}-\d{2}$/.test(day) && val && typeof val === 'object') {
          const e = val as Record<string, unknown>;
          activity[day] = {
            reviewed: typeof e.reviewed === 'number' && Number.isFinite(e.reviewed) ? Math.max(0, Math.floor(e.reviewed)) : 0,
            mastered: typeof e.mastered === 'number' && Number.isFinite(e.mastered) ? Math.max(0, Math.floor(e.mastered)) : 0,
          };
        }
      }
    }
    if (srsRes.count === 0 && Object.keys(notes).length === 0 && journal.length === 0) {
      throw new Error('备份文件中未检测到有效的学习进度或笔记记录');
    }
    return { records: srsRes.records, count: srsRes.count, notes, journal, activity };
  }

  // Legacy v1 flat Record<string, SrsRecord>
  const res = sanitizeSrsMap(parsed);
  if (res.count === 0) {
    throw new Error('备份文件中未检测到有效的学习进度记录');
  }
  return { records: res.records, count: res.count, notes: {}, journal: [], activity: {} };
}

function isValidStatus(v: unknown): v is SrsRecord['status'] {
  return v === 'new' || v === 'learning' || v === 'mastered';
}

export function sanitizeSrsMap(input: unknown): { records: Record<string, SrsRecord>; count: number } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('进度文件格式不正确：顶层应为 JSON 对象');
  }
  const out: Record<string, SrsRecord> = {};
  let count = 0;
  for (const [key, val] of Object.entries(input as Record<string, unknown>)) {
    if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
    const r = val as Record<string, unknown>;
    const ease = typeof r.ease === 'number' && Number.isFinite(r.ease) ? Math.min(3.0, Math.max(1.3, r.ease)) : 2.5;
    const interval = typeof r.interval === 'number' && Number.isFinite(r.interval) && r.interval >= 0 ? r.interval : 0;
    const reps = typeof r.reps === 'number' && Number.isFinite(r.reps) && r.reps >= 0 ? Math.floor(r.reps) : 0;
    const lapses = typeof r.lapses === 'number' && Number.isFinite(r.lapses) && r.lapses >= 0 ? Math.floor(r.lapses) : 0;
    const dueAt = typeof r.dueAt === 'number' && Number.isFinite(r.dueAt) ? r.dueAt : Date.now();
    const status: SrsRecord['status'] = isValidStatus(r.status) ? r.status : reps >= 2 ? 'mastered' : 'learning';
    out[key] = {
      itemId: typeof r.itemId === 'string' && r.itemId ? r.itemId : key,
      ease: Number(ease.toFixed(2)),
      interval,
      reps,
      lapses,
      dueAt,
      status,
      starred: Boolean(r.starred),
      lastReviewedAt:
        typeof r.lastReviewedAt === 'number' && Number.isFinite(r.lastReviewedAt) ? r.lastReviewedAt : undefined,
    };
    count += 1;
  }
  return { records: out, count };
}

export function parseAndValidateSrsJson(jsonText: string): { records: Record<string, SrsRecord>; count: number } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('JSON 解析失败，请确认导入的是有效的学习进度备份文件');
  }
  const res = sanitizeSrsMap(parsed);
  if (res.count === 0) {
    throw new Error('备份文件中未检测到有效的学习进度记录');
  }
  return res;
}

/**
 * Seamlessly migrate legacy row-based word IDs (e.g. w_0001) to deterministic canonical IDs (w:respect).
 */
export function migrateLegacySrsMap(
  map: Record<string, SrsRecord>,
  words: WordEntry[]
): { map: Record<string, SrsRecord>; migrated: boolean } {
  const rowToNewId = new Map<string, string>();
  for (let i = 0; i < words.length; i++) {
    const legacyKey = `w_${String(i + 1).padStart(4, '0')}`;
    rowToNewId.set(legacyKey, words[i].id);
  }

  let migrated = false;
  const next: Record<string, SrsRecord> = {};
  for (const [k, rec] of Object.entries(map)) {
    const mapped = rowToNewId.get(k);
    if (mapped && mapped !== k) {
      migrated = true;
      if (!next[mapped]) {
        next[mapped] = { ...rec, itemId: mapped };
      }
    } else {
      next[k] = rec;
    }
  }
  return { map: next, migrated };
}

/**
 * Simplified SM-2 Spaced Repetition Scheduler (for Flashcard & Quiz modes).
 * quality: 1 = 忘记 (Again), 2 = 模糊 (Hard), 3 = 掌握 (Good)
 */
export function reviewSrsItem(prev: SrsRecord | undefined, itemId: string, quality: 1 | 2 | 3): SrsRecord {
  const now = Date.now();
  const DAY = 86400_000;
  const base: SrsRecord = prev || {
    itemId,
    ease: 2.5,
    interval: 0,
    reps: 0,
    lapses: 0,
    dueAt: now,
    status: 'new',
    starred: false,
  };

  let { ease, interval, reps, lapses } = base;
  let status: SrsRecord['status'] = base.status;

  if (quality === 1) {
    reps = 0;
    lapses += 1;
    interval = 0.01; // ~15 minutes later
    ease = Math.max(1.3, ease - 0.2);
    status = 'learning';
  } else if (quality === 2) {
    reps = Math.max(1, reps);
    interval = reps <= 1 ? 1 : Math.max(1, Math.round(interval * 1.2));
    ease = Math.max(1.3, ease - 0.08);
    status = 'learning';
  } else {
    reps += 1;
    if (reps === 1) interval = 1;
    else if (reps === 2) interval = 4;
    else interval = Math.max(1, Math.round(interval * ease));
    ease = Math.min(3.0, ease + 0.08);
    status = reps >= 2 ? 'mastered' : 'learning';
  }

  return {
    ...base,
    ease: Number(ease.toFixed(2)),
    interval,
    reps,
    lapses,
    dueAt: now + interval * DAY,
    status,
    lastReviewedAt: now,
  };
}

/**
 * Instant 1-click mastery toggle for study cards & family matrix views.
 * Marking mastered sets status='mastered' immediately with a 4-day initial review interval;
 * unmarking resets to 'learning' due now.
 */
export function toggleWordMastered(prev: SrsRecord | undefined, itemId: string): SrsRecord {
  const now = Date.now();
  const DAY = 86400_000;
  const base: SrsRecord = prev || {
    itemId,
    ease: 2.5,
    interval: 0,
    reps: 0,
    lapses: 0,
    dueAt: now,
    status: 'new',
    starred: false,
  };

  if (base.status === 'mastered') {
    return {
      ...base,
      reps: 0,
      interval: 1,
      dueAt: now,
      status: 'learning',
      lastReviewedAt: now,
    };
  }

  const nextInterval = Math.max(4, base.interval || 0);
  return {
    ...base,
    reps: Math.max(2, base.reps + 1),
    interval: nextInterval,
    dueAt: now + nextInterval * DAY,
    status: 'mastered',
    lastReviewedAt: now,
  };
}

// IndexedDB for storing multiple user-imported AnalyzedBooks locally (no 5MB localStorage limit!)
function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('当前浏览器环境不支持 IndexedDB 本地词书存储'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_BOOKS)) {
        db.createObjectStore(STORE_BOOKS, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('打开本地词书数据库失败'));
  });
}

async function deleteFromIndexedDb(id: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_BOOKS, 'readwrite');
    tx.objectStore(STORE_BOOKS).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export interface StoredBookMeta {
  id: string;
  bookName: string;
  total: number;
  derivativeTotal: number;
  standaloneTotal: number;
  importedAt: string;
}

export function listSavedBooksMeta(): StoredBookMeta[] {
  try {
    const raw = localStorage.getItem(BOOKS_META_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export interface SaveBookResult {
  id: string;
  persisted: boolean;
  reusedExisting: boolean;
}

export async function saveBookToLibrary(book: AnalyzedBook): Promise<SaveBookResult> {
  const existingMetas = listSavedBooksMeta();
  const sameNameMeta = existingMetas.find((m) => m.bookName === book.meta.bookName);
  const reusedExisting = Boolean(sameNameMeta);
  const id = sameNameMeta?.id || book.meta.bookId || `book_${Date.now()}`;
  book.meta.bookId = id;

  // Persist into IndexedDB first — never write phantom metadata if IDB fails!
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_BOOKS, 'readwrite');
      tx.objectStore(STORE_BOOKS).put({ id, book });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    return { id, persisted: false, reusedExisting };
  }

  const nextMetas = existingMetas.filter((m) => m.id !== id);
  nextMetas.unshift({
    id,
    bookName: book.meta.bookName,
    total: book.stats.total,
    derivativeTotal: book.stats.derivativeTotal,
    standaloneTotal: book.stats.standaloneTotal,
    importedAt: book.meta.importedAt || new Date().toISOString(),
  });

  // Cleanly evict books beyond MAX_SAVED_BOOKS from both IDB and localStorage
  const kept = nextMetas.slice(0, MAX_SAVED_BOOKS);
  const evicted = nextMetas.slice(MAX_SAVED_BOOKS);
  for (const old of evicted) {
    try {
      await deleteFromIndexedDb(old.id);
    } catch {
      // ignore cleanup error
    }
    try {
      localStorage.removeItem(PROGRESS_PREFIX + old.id);
      localStorage.removeItem(NOTES_PREFIX + old.id);
      localStorage.removeItem(JOURNAL_PREFIX + old.id);
    } catch {
      // ignore
    }
  }

  try {
    localStorage.setItem(BOOKS_META_KEY, JSON.stringify(kept));
    localStorage.setItem(ACTIVE_BOOK_KEY, id);
  } catch {
    // ignore quota error
  }
  return { id, persisted: true, reusedExisting };
}

export async function loadBookFromLibrary(id: string): Promise<AnalyzedBook | null> {
  try {
    const db = await openDb();
    return await new Promise<AnalyzedBook | null>((resolve, reject) => {
      const tx = db.transaction(STORE_BOOKS, 'readonly');
      const req = tx.objectStore(STORE_BOOKS).get(id);
      req.onsuccess = () => resolve(req.result ? req.result.book : null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function deleteBookFromLibrary(id: string): Promise<void> {
  try {
    await deleteFromIndexedDb(id);
  } catch {
    // ignore
  }
  const metas = listSavedBooksMeta().filter((m) => m.id !== id);
  try {
    localStorage.setItem(BOOKS_META_KEY, JSON.stringify(metas));
    localStorage.removeItem(PROGRESS_PREFIX + id);
    localStorage.removeItem(NOTES_PREFIX + id);
    localStorage.removeItem(JOURNAL_PREFIX + id);
    if (localStorage.getItem(ACTIVE_BOOK_KEY) === id) {
      localStorage.removeItem(ACTIVE_BOOK_KEY);
    }
  } catch {
    // ignore
  }
}

export function getActiveBookId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_BOOK_KEY);
  } catch {
    return null;
  }
}

export function setActiveBookId(id: string): void {
  try {
    localStorage.setItem(ACTIVE_BOOK_KEY, id);
  } catch {
    // ignore
  }
}
