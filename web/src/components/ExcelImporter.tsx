import { useRef, useState } from 'react';
import { Upload, FileSpreadsheet, Download, Trash2, CheckCircle2, Sparkles, Database, Loader2 } from 'lucide-react';
import { parseExcelOrCsvFile } from '../engine/excelParser';
import { analyzeVocabularyBook } from '../engine/analyzer';
import { downloadAnalyzedXlsx } from '../engine/xlsxExporter';
import type { ActivityLog, AnalyzedBook, NotebookEntry, SrsRecord } from '../engine/types';
import { buildProgressBackupJson, type StoredBookMeta } from '../store/storage';

interface Props {
  currentBook: AnalyzedBook | null;
  savedBooks: StoredBookMeta[];
  srsMap: Record<string, SrsRecord>;
  notesMap: Record<string, string>;
  journalNotes: NotebookEntry[];
  activityLog: ActivityLog;
  exportingHtml?: boolean;
  onBookAnalyzed: (book: AnalyzedBook) => Promise<void>;
  onSwitchBook: (bookId: string) => Promise<void>;
  onDeleteBook: (bookId: string) => Promise<void>;
  onExportHtml: (includeProgress?: boolean) => void;
  onImportProgressJson: (jsonText: string) => void;
}

export function ExcelImporter({
  currentBook,
  savedBooks,
  srsMap,
  notesMap,
  journalNotes,
  activityLog,
  exportingHtml = false,
  onBookAnalyzed,
  onSwitchBook,
  onDeleteBook,
  onExportHtml,
  onImportProgressJson,
}: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const progressRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [bundleProgressInHtml, setBundleProgressInHtml] = useState(false);

  const handleFile = async (file: File) => {
    setBusy(true);
    setError(null);
    setLastResult(null);
    try {
      const t0 = performance.now();
      const raw = await parseExcelOrCsvFile(file);
      // Yield one frame so the busy UI paints smoothly before synchronous analysis
      await new Promise((r) => setTimeout(r, 16));
      const analyzed = analyzeVocabularyBook(raw);
      await onBookAnalyzed(analyzed);
      const ms = Math.round(performance.now() - t0);
      const partialN = analyzed.stats.partialAffixWords ?? 0;
      setLastResult(
        `已纯代码解析「${analyzed.meta.bookName}」（耗时 ${ms}ms）：共 ${analyzed.stats.total} 词 → 完全派生 ${analyzed.stats.derivativeTotal} 词（${analyzed.stats.familyCount} 词族）+ 含词缀提示 ${partialN} 词 + 原生独立词 ${analyzed.stats.standaloneTotal - partialN} 词！`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : '解析文件失败，请确认格式为两列 Excel (.xlsx) 或 CSV/TSV');
    } finally {
      setBusy(false);
    }
  };

  const exportProgressJson = () => {
    if (!currentBook) return;
    const json = buildProgressBackupJson(srsMap, notesMap, activityLog, currentBook.meta.bookName, journalNotes);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${currentBook.meta.bookName}_学习进度备份.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  };

  return (
    <div className="space-y-6">
      {/* Dropzone */}
      <div className="rc-card rounded-2xl p-6 space-y-4">
        <div>
          <h1 className="text-xl font-bold">导入两列 Excel 词表 · 全自动代码剖析</h1>
          <p className="text-xs rc-muted mt-1 leading-relaxed">
            100% 浏览器本地纯代码运算（零 AI 调用、零数据上传、毫秒级完成）。支持无表头或带表头的两列{' '}
            <code>.xlsx</code> / <code>.csv</code>（兼容 UTF-8 与 GBK/GB18030 中文编码）/ <code>.tsv</code>（第 1 列单词，第 2 列释义）。
          </p>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            const f = e.dataTransfer.files[0];
            if (f) void handleFile(f);
          }}
          onClick={() => !busy && fileRef.current?.click()}
          className={`border-2 border-dashed rounded-2xl p-10 text-center cursor-pointer transition-colors space-y-3 ${
            dragging
              ? 'border-amber-500 bg-amber-50/70 dark:bg-amber-950/30'
              : 'rc-border rc-subtle hover:border-amber-500'
          }`}
        >
          <input
            ref={fileRef}
            type="file"
            accept=".xlsx,.csv,.tsv,.txt"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleFile(f);
              e.target.value = '';
            }}
          />
          <div className="w-12 h-12 rounded-2xl bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-400 mx-auto flex items-center justify-center">
            {busy ? <Loader2 className="w-6 h-6 animate-spin" /> : <Upload className="w-6 h-6" />}
          </div>
          <div>
            <p className="font-semibold text-base">
              {busy ? '正在运行纯代码构词剖析引擎...' : '点击选择或直接拖拽 Excel (.xlsx / .csv / .tsv) 到此处'}
            </p>
            <p className="text-xs rc-muted mt-1">
              格式要求：A 列为英文单词，B 列为中文释义（同名导入自动保留原有学习进度）
            </p>
          </div>
        </div>

        {lastResult && (
          <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 p-3.5 text-sm text-emerald-900 dark:text-emerald-200 flex items-start gap-2">
            <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5 text-emerald-600" />
            <span>{lastResult}</span>
          </div>
        )}

        {error && (
          <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 p-3.5 text-sm text-rose-800 dark:text-rose-200">
            {error}
          </div>
        )}
      </div>

      {/* Export Offline Single-File HTML & 3-Sheet Excel */}
      {currentBook && (
        <div className="rc-card rounded-2xl p-6 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 font-bold text-base">
                <Sparkles className="w-4 h-4 text-amber-600" />
                一键导出离线学习包（HTML 网页 / 3 表剖析 Excel）
              </div>
              <p className="text-xs rc-muted leading-relaxed">
                将「{currentBook.meta.bookName}」的完整 v3.0 五级剖析打包成单个离线 <code>.html</code> 文件（发到手机/平板直接打开），或下载含「派生词分组 / 其他独立词 / 词素专学库」的 3 表 <code>.xlsx</code> 文件。
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => downloadAnalyzedXlsx(currentBook)}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold rc-subtle border rc-border hover:border-emerald-500 transition-colors cursor-pointer"
              >
                <FileSpreadsheet className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                下载 3 表剖析 Excel
              </button>
              <button
                disabled={exportingHtml}
                onClick={() => onExportHtml(bundleProgressInHtml)}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold bg-amber-600 text-white hover:bg-amber-700 cursor-pointer disabled:opacity-50"
              >
                {exportingHtml ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                {exportingHtml ? '打包中...' : '下载离线 HTML'}
              </button>
            </div>
          </div>
          <label className="inline-flex items-center gap-2 text-xs rc-muted cursor-pointer select-none pt-2 border-t rc-border">
            <input
              type="checkbox"
              checked={bundleProgressInHtml}
              onChange={(e) => setBundleProgressInHtml(e.target.checked)}
              className="accent-amber-600"
            />
            <span>
              导出离线 HTML 时<strong>同时附带当前背词进度与笔记本</strong>（发到手机或新电脑打开可自动无缝续背；公开分享给他人时建议保持关闭）
            </span>
          </label>
        </div>
      )}

      {/* Multi-book Library */}
      <div className="rc-card rounded-2xl p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-bold text-base flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-amber-600" />
              本地多词书库（IndexedDB 持久化）
            </h2>
            <p className="text-xs rc-muted mt-0.5">随时在不同词书之间切换，各自独立记录掌握进度</p>
          </div>
        </div>

        {savedBooks.length === 0 ? (
          <div className="text-xs rc-muted rc-subtle rounded-xl p-4">
            {currentBook
              ? `当前正在学习内置示范词书「${currentBook.meta.bookName}」。拖入新 Excel 后会自动加入本地词书列表。`
              : '尚未导入本地词书，请在上方拖入 .xlsx 或 .csv 文件。'}
          </div>
        ) : (
          <div className="space-y-2">
            {savedBooks.map((b) => {
              const active = currentBook?.meta.bookId === b.id;
              const confirming = confirmDeleteId === b.id;
              return (
                <div
                  key={b.id}
                  className={`rounded-xl p-3.5 border flex items-center justify-between gap-3 ${
                    active ? 'border-amber-500 bg-amber-50/50 dark:bg-amber-950/25' : 'rc-border rc-subtle'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-sm truncate flex items-center gap-2">
                      {b.bookName}
                      {active && (
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-600 text-white">当前</span>
                      )}
                    </div>
                    <div className="text-xs rc-muted mt-0.5">
                      共 {b.total} 词 · 派生 {b.derivativeTotal} / 独立 {b.standaloneTotal}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {!active && !confirming && (
                      <button
                        onClick={() => void onSwitchBook(b.id)}
                        className="px-3 py-1.5 rounded-lg text-xs font-medium bg-stone-900 text-white dark:bg-amber-600 cursor-pointer"
                      >
                        切换学习
                      </button>
                    )}
                    {confirming ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => {
                            setConfirmDeleteId(null);
                            void onDeleteBook(b.id);
                          }}
                          className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-rose-600 text-white hover:bg-rose-700 cursor-pointer"
                        >
                          确认删除
                        </button>
                        <button
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2.5 py-1 rounded-lg text-xs rc-subtle border rc-border cursor-pointer"
                        >
                          取消
                        </button>
                      </div>
                    ) : (
                      <button
                        onClick={() => setConfirmDeleteId(b.id)}
                        className="p-1.5 rounded-lg rc-muted hover:text-rose-600 cursor-pointer"
                        title="删除此词书（含其学习进度）"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Progress Backup */}
      {currentBook && (
        <div className="rc-card rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="font-bold text-sm flex items-center gap-2">
              <Database className="w-4 h-4 text-emerald-600" />
              学习进度、助记笔记与打卡备份
            </div>
            <p className="text-xs rc-muted">换电脑或换浏览器时，一键导出/恢复全部掌握进度、个人笔记与每日打卡（向下兼容旧版备份）</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={exportProgressJson}
              className="px-3.5 py-2 rounded-xl text-xs font-medium rc-subtle border rc-border hover:border-amber-500 cursor-pointer"
            >
              导出进度 JSON
            </button>
            <button
              onClick={() => progressRef.current?.click()}
              className="px-3.5 py-2 rounded-xl text-xs font-medium rc-subtle border rc-border hover:border-amber-500 cursor-pointer"
            >
              导入进度 JSON
            </button>
            <input
              ref={progressRef}
              type="file"
              accept=".json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) {
                  f.text().then(onImportProgressJson).catch(() => {});
                }
                e.target.value = '';
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
