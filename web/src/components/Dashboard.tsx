import {
  ArrowRight,
  AudioLines,
  BookMarked,
  BookOpen,
  Clock,
  Download,
  GitBranch,
  GraduationCap,
  Keyboard,
  Layers,
  Loader2,
  MousePointerClick,
  Puzzle,
  Upload,
} from 'lucide-react';
import type {
  ActiveTab,
  AnalyzedBook,
  NotebookEntry,
  PracticeScope,
  SrsRecord,
  UserSettings,
} from '../engine/types';
import { PHONEMES } from '../engine/phonetics';

interface Props {
  book: AnalyzedBook;
  srsMap: Record<string, SrsRecord>;
  notesMap: Record<string, string>;
  journalNotes: NotebookEntry[];
  settings: UserSettings;
  exportingHtml?: boolean;
  onNavigate: (tab: ActiveTab) => void;
  onStartPractice: (scope: PracticeScope) => void;
  onSelectMorpheme: (id: string) => void;
  onJumpToFamily: (familyId: string) => void;
  onExportHtml: () => void;
}

const REVIEW_NODES = [
  { time: '20 分钟后', action: '回看刚学词族，点「连读本族」磨一遍耳朵' },
  { time: '第 1 天', action: '进「复习与测验」刷一轮到期闪卡' },
  { time: '第 4 天', action: '在「笔记本 · 错词本」定向专刷忘过的词' },
  { time: '第 7–15 天', action: '用「听写拼词」检验，彻底转入长时记忆' },
];

export function Dashboard({
  book,
  srsMap,
  notesMap,
  journalNotes,
  settings,
  exportingHtml = false,
  onNavigate,
  onStartPractice,
  onSelectMorpheme,
  onJumpToFamily,
  onExportHtml,
}: Props) {
  const { stats } = book;

  const effectiveDerivatives = book.words.filter((w) =>
    settings.singleRootInDerivative ? w.track === 'derivative' : w.track === 'derivative' && w.subType !== 'single_root'
  );
  const effectiveStandalones = book.words.filter((w) =>
    settings.singleRootInDerivative ? w.track === 'standalone' : w.track === 'standalone' || w.subType === 'single_root'
  );

  const derivMastered = effectiveDerivatives.filter((w) => srsMap[w.id]?.status === 'mastered').length;
  const standMastered = effectiveStandalones.filter((w) => srsMap[w.id]?.status === 'mastered').length;
  const totalMastered = derivMastered + standMastered;
  const totalMasteredPct = Math.round((totalMastered / Math.max(1, stats.total)) * 100);

  const activeMorphemes = book.morphemes.filter((m) => m.count > 0);
  const morphMastered = activeMorphemes.filter((m) => srsMap[m.id]?.status === 'mastered').length;
  const phonemeMastered = PHONEMES.filter((p) => srsMap[p.id]?.status === 'mastered').length;

  const now = Date.now();
  const dueWordsCount = book.words.filter((w) => {
    const rec = srsMap[w.id];
    return Boolean(rec && rec.dueAt <= now);
  }).length;
  const lapsedWordsCount = book.words.filter((w) => (srsMap[w.id]?.lapses || 0) > 0).length;
  const totalNotesCount = journalNotes.length + Object.keys(notesMap).length;
  const partialAffixCount =
    stats.partialAffixWords ?? book.words.filter((w) => w.subType === 'partial_affix').length;
  const pureStandaloneCount = Math.max(0, effectiveStandalones.length - partialAffixCount);
  const multiRootCount =
    stats.multiRootWords ?? book.words.filter((w) => w.formationType === 'multi_root').length;
  const affixWordCount = book.words.filter(
    (w) => w.track === 'derivative' && (w.formationType === 'affix_word' || w.subType === 'base_chain')
  ).length;
  const compoundCount = stats.compoundWords ?? book.words.filter((w) => w.subType === 'compound').length;
  const fullRootCount = Math.max(0, effectiveDerivatives.length - affixWordCount - compoundCount);

  const topRoots = book.morphemes
    .filter((m) => m.type === 'root' && m.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 9);

  const topFamilies = book.families.filter((f) => f.subType === 'root_family' && f.count >= 2).slice(0, 6);

  return (
    <div className="space-y-8">
      {/* 1. Editorial Hero: What this tool does + current book overview */}
      <section className="rc-card rounded-3xl p-6 md:p-8 space-y-6">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-6">
          <div className="space-y-2.5 max-w-2xl">
            <div className="text-sm font-semibold text-amber-700 dark:text-amber-400">
              词源工坊 · 派生词与音标记忆系统
            </div>
            <h1 className="text-2xl md:text-3xl font-bold tracking-tight leading-snug">
              {book.meta.bookName}
            </h1>
            <p className="text-base rc-muted leading-relaxed">
              自动把整本词表按词根词缀分组，配齐 44 个音标拆拼发声、间隔复习与笔记本，帮你顺着构词规律成片记词。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('import')}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold rc-subtle border rc-border hover:border-amber-500 transition-colors cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              导入自己的词表
            </button>
            <button
              type="button"
              disabled={exportingHtml}
              onClick={onExportHtml}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold bg-amber-600 text-white hover:bg-amber-700 shadow-sm transition-colors cursor-pointer disabled:opacity-50"
            >
              {exportingHtml ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
              {exportingHtml ? '打包中...' : '导出离线网页'}
            </button>
          </div>
        </div>

        {/* Clean 4-number book summary + 5-tier morphological distribution bar */}
        <div className="space-y-4 pt-5 border-t rc-border">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div>
              <div className="text-2xl md:text-3xl font-bold tabular-nums">{stats.total}</div>
              <div className="text-sm rc-muted mt-0.5">词书总词数</div>
            </div>
            <div>
              <div className="text-2xl md:text-3xl font-bold tabular-nums text-amber-600 dark:text-amber-400">
                {effectiveDerivatives.length}
              </div>
              <div className="text-sm rc-muted mt-0.5">
                完全派生词（{stats.familyCount} 词族）
              </div>
            </div>
            <div>
              <div className="text-2xl md:text-3xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                {effectiveStandalones.length}
              </div>
              <div className="text-sm rc-muted mt-0.5">
                独立词{partialAffixCount > 0 ? `（含 ${partialAffixCount} 词缀提示）` : ''}
              </div>
            </div>
            <div>
              <div className="text-2xl md:text-3xl font-bold tabular-nums">{totalMasteredPct}%</div>
              <div className="text-sm rc-muted mt-0.5">
                已掌握 {totalMastered} / {stats.total}
              </div>
            </div>
          </div>

          {/* 5-tier breakdown bar */}
          <div className="space-y-2">
            <div className="h-2.5 rounded-full overflow-hidden flex bg-black/5 dark:bg-white/10">
              {fullRootCount > 0 && (
                <div
                  className="bg-amber-500 h-full"
                  style={{ width: `${(fullRootCount / Math.max(1, stats.total)) * 100}%` }}
                  title={`词根派生（含 ${multiRootCount} 双词根）：${fullRootCount} 词`}
                />
              )}
              {affixWordCount > 0 && (
                <div
                  className="bg-violet-500 h-full"
                  style={{ width: `${(affixWordCount / Math.max(1, stats.total)) * 100}%` }}
                  title={`词缀 + 单词：${affixWordCount} 词`}
                />
              )}
              {compoundCount > 0 && (
                <div
                  className="bg-sky-500 h-full"
                  style={{ width: `${(compoundCount / Math.max(1, stats.total)) * 100}%` }}
                  title={`双词复合：${compoundCount} 词`}
                />
              )}
              {partialAffixCount > 0 && (
                <div
                  className="bg-teal-500 h-full"
                  style={{ width: `${(partialAffixCount / Math.max(1, stats.total)) * 100}%` }}
                  title={`含词缀提示：${partialAffixCount} 词`}
                />
              )}
              {pureStandaloneCount > 0 && (
                <div
                  className="bg-stone-400/70 dark:bg-slate-600 h-full"
                  style={{ width: `${(pureStandaloneCount / Math.max(1, stats.total)) * 100}%` }}
                  title={`原生独立词：${pureStandaloneCount} 词`}
                />
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs rc-muted">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
                词根派生 {fullRootCount}{multiRootCount > 0 ? `（含${multiRootCount}双词根）` : ''}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-violet-500" />
                词缀+单词 {affixWordCount}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-sky-500" />
                双词复合 {compoundCount}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-teal-500" />
                含词缀提示 {partialAffixCount}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-stone-400 dark:bg-slate-600" />
                原生独立词 {pureStandaloneCount}
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* 2. How to Use: Clear 4-Step Learning Guide */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-xl font-bold tracking-tight">怎么使用 · 四步高效记词</h2>
          <span className="text-sm rc-muted">按顺序学更顺手，也可以直接点击任一步开始</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <button
            type="button"
            onClick={() => onNavigate('phonetics')}
            className="text-left rc-card rounded-2xl p-5 hover:border-rose-400 dark:hover:border-rose-500 transition-colors group cursor-pointer flex flex-col justify-between gap-4"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-mono text-sm font-bold px-2.5 py-0.5 rounded-lg bg-rose-50 text-rose-700 dark:bg-rose-950/80 dark:text-rose-300">
                  01
                </span>
                <AudioLines className="w-5 h-5 text-rose-500" />
              </div>
              <h3 className="text-lg font-bold">先认音标 · 会拼读</h3>
              <p className="text-sm rc-muted leading-relaxed">
                点音标即发声，每个单词都支持逐音素拆拼。
              </p>
            </div>
            <div className="pt-3 border-t rc-border flex items-center justify-between text-sm">
              <span className="rc-muted tabular-nums">
                已学 {phonemeMastered} / {PHONEMES.length}
              </span>
              <span className="font-semibold text-rose-600 dark:text-rose-400 inline-flex items-center gap-1 group-hover:translate-x-0.5 transition-transform">
                音标库 <ArrowRight className="w-4 h-4" />
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('morphemes')}
            className="text-left rc-card rounded-2xl p-5 hover:border-blue-400 dark:hover:border-blue-500 transition-colors group cursor-pointer flex flex-col justify-between gap-4"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-mono text-sm font-bold px-2.5 py-0.5 rounded-lg bg-blue-50 text-blue-700 dark:bg-blue-950/80 dark:text-blue-300">
                  02
                </span>
                <Puzzle className="w-5 h-5 text-blue-500" />
              </div>
              <h3 className="text-lg font-bold">再记词素 · 打地基</h3>
              <p className="text-sm rc-muted leading-relaxed">
                先认熟核心词根和前后缀，看懂单词的拼装逻辑。
              </p>
            </div>
            <div className="pt-3 border-t rc-border flex items-center justify-between text-sm">
              <span className="rc-muted tabular-nums">
                已学 {morphMastered} / {activeMorphemes.length}
              </span>
              <span className="font-semibold text-blue-600 dark:text-blue-400 inline-flex items-center gap-1 group-hover:translate-x-0.5 transition-transform">
                词素库 <ArrowRight className="w-4 h-4" />
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('derivatives')}
            className="text-left rc-card rounded-2xl p-5 hover:border-amber-400 dark:hover:border-amber-500 transition-colors group cursor-pointer flex flex-col justify-between gap-4"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-mono text-sm font-bold px-2.5 py-0.5 rounded-lg bg-amber-50 text-amber-800 dark:bg-amber-950/80 dark:text-amber-300">
                  03
                </span>
                <GitBranch className="w-5 h-5 text-amber-500" />
              </div>
              <h3 className="text-lg font-bold">刷词族 · 成片记住</h3>
              <p className="text-sm rc-muted leading-relaxed">
                同词根单词集中对照记忆，支持整族一键连读。
              </p>
            </div>
            <div className="pt-3 border-t rc-border flex items-center justify-between text-sm">
              <span className="rc-muted tabular-nums">
                已会 {derivMastered} / {effectiveDerivatives.length}
              </span>
              <span className="font-semibold text-amber-600 dark:text-amber-400 inline-flex items-center gap-1 group-hover:translate-x-0.5 transition-transform">
                派生词 <ArrowRight className="w-4 h-4" />
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('standalone')}
            className="text-left rc-card rounded-2xl p-5 hover:border-emerald-400 dark:hover:border-emerald-500 transition-colors group cursor-pointer flex flex-col justify-between gap-4"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-mono text-sm font-bold px-2.5 py-0.5 rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-950/80 dark:text-emerald-300">
                  04
                </span>
                <Layers className="w-5 h-5 text-emerald-500" />
              </div>
              <h3 className="text-lg font-bold">攻独立词 · 勤复盘</h3>
              <p className="text-sm rc-muted leading-relaxed">
                非派生词每 20 词分组对照防混，难词收进笔记本。
              </p>
            </div>
            <div className="pt-3 border-t rc-border flex items-center justify-between text-sm">
              <span className="rc-muted tabular-nums">
                已会 {standMastered} / {effectiveStandalones.length}
              </span>
              <span className="font-semibold text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1 group-hover:translate-x-0.5 transition-transform">
                独立词 <ArrowRight className="w-4 h-4" />
              </span>
            </div>
          </button>
        </div>

        {/* 3 Plain-Spoken Quick Usage Tips */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          <div className="rc-card rounded-2xl px-5 py-4 flex items-start gap-3.5">
            <MousePointerClick className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="font-semibold text-sm">点任意单词可放大精讲</div>
              <p className="text-sm rc-muted">看词根树、点音标拼读、写助记并一键摘录。</p>
            </div>
          </div>

          <div className="rc-card rounded-2xl px-5 py-4 flex items-start gap-3.5">
            <Keyboard className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="font-semibold text-sm">按 Ctrl + K 全局快搜</div>
              <p className="text-sm rc-muted">搜单词、词根、音标或笔记，方向键直达。</p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('notebook')}
            className="text-left rc-card rounded-2xl px-5 py-4 flex items-start gap-3.5 hover:border-violet-400 dark:hover:border-violet-500 transition-colors cursor-pointer"
          >
            <BookMarked className="w-5 h-5 text-violet-600 dark:text-violet-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="font-semibold text-sm">
                学习笔记本{totalNotesCount > 0 ? `（${totalNotesCount} 条记录）` : ''}
              </div>
              <p className="text-sm rc-muted">
                {lapsedWordsCount > 0
                  ? `已自动收录 ${lapsedWordsCount} 个易忘词，支持串联造句与导出。`
                  : '自动汇总错词与助记，支持多词造句和导出讲义。'}
              </p>
            </div>
          </button>
        </div>
      </section>

      {/* 3. Ebbinghaus Forgetting Curve & Scientific Review Advice (No Check-In Pressure) */}
      <section className="rc-card rounded-3xl p-6 md:p-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold tracking-tight">艾宾浩斯记忆曲线 · 科学复习建议</h2>
            <p className="text-sm rc-muted mt-1">
              不用追求天天硬背打卡，踩准下面 4 个遗忘临界点回头看一眼，记住的效率最高。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => onStartPractice(dueWordsCount > 0 ? 'due' : 'all')}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold bg-amber-600 text-white hover:bg-amber-700 shadow-sm transition-colors cursor-pointer"
            >
              {dueWordsCount > 0 ? <Clock className="w-4 h-4" /> : <GraduationCap className="w-4 h-4" />}
              {dueWordsCount > 0 ? `复习到期词 (${dueWordsCount})` : '去闪卡测验复习'}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('notebook')}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold rc-subtle border rc-border hover:border-amber-500 transition-colors cursor-pointer"
            >
              <BookMarked className="w-4 h-4" />
              打开错词笔记本
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
          {/* Visual Ebbinghaus SVG Curve */}
          <div className="lg:col-span-7 rc-subtle rounded-2xl border rc-border p-4 md:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="font-semibold">记忆留存率对比</span>
              <div className="flex items-center gap-4 text-xs sm:text-sm">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-0.5 bg-amber-500 rounded-full inline-block" />
                  按节点复习
                </span>
                <span className="inline-flex items-center gap-1.5 rc-muted">
                  <span className="w-3 h-0.5 border-t-2 border-dashed border-stone-400 dark:border-slate-500 inline-block" />
                  完全不复习
                </span>
              </div>
            </div>

            <svg
              viewBox="0 0 560 220"
              className="w-full h-auto overflow-visible"
              role="img"
              aria-label="艾宾浩斯遗忘曲线与间隔复习强化曲线示意图"
            >
              {/* Horizontal reference grid */}
              {[
                { y: 28, label: '100%' },
                { y: 98, label: '60%' },
                { y: 168, label: '20%' },
              ].map((g) => (
                <g key={g.label}>
                  <line
                    x1="46"
                    y1={g.y}
                    x2="540"
                    y2={g.y}
                    stroke="currentColor"
                    strokeOpacity="0.12"
                    strokeDasharray="4 4"
                  />
                  <text
                    x="38"
                    y={g.y + 4}
                    textAnchor="end"
                    fontSize="11"
                    fill="currentColor"
                    opacity="0.55"
                  >
                    {g.label}
                  </text>
                </g>
              ))}

              {/* Natural forgetting curve (no review) */}
              <path
                d="M 52 28 C 90 95, 130 132, 200 148 C 300 165, 420 172, 536 176"
                fill="none"
                stroke="currentColor"
                strokeOpacity="0.35"
                strokeWidth="2.2"
                strokeDasharray="6 5"
              />

              {/* Spaced repetition retention curve */}
              <path
                d="M 52 28 Q 92 78 130 88 L 130 34 Q 178 66 232 76 L 232 32 Q 302 52 368 58 L 368 30 Q 452 40 536 44"
                fill="none"
                stroke="#d97706"
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
              />

              {/* Milestone points & X-axis labels */}
              {[
                { x: 52, y: 28, label: '刚学完', showDot: false },
                { x: 130, y: 34, label: '20分钟', showDot: true },
                { x: 232, y: 32, label: '第1天', showDot: true },
                { x: 368, y: 30, label: '第4天', showDot: true },
                { x: 526, y: 44, label: '第7–15天', showDot: true },
              ].map((pt) => (
                <g key={pt.label}>
                  {pt.showDot && (
                    <>
                      <circle cx={pt.x} cy={pt.y} r="7" fill="#f59e0b" fillOpacity="0.22" />
                      <circle cx={pt.x} cy={pt.y} r="4" fill="#d97706" />
                    </>
                  )}
                  <text
                    x={pt.x}
                    y="204"
                    textAnchor="middle"
                    fontSize="12"
                    fontWeight="600"
                    fill="currentColor"
                    opacity="0.72"
                  >
                    {pt.label}
                  </text>
                </g>
              ))}
            </svg>
          </div>

          {/* 4 Practical Review Recommendations */}
          <div className="lg:col-span-5 space-y-3">
            {REVIEW_NODES.map((node, idx) => (
              <div
                key={node.time}
                className="rc-subtle rounded-2xl border rc-border px-4 py-3.5 flex items-start gap-3"
              >
                <span className="w-7 h-7 rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-300 font-mono text-sm font-bold flex items-center justify-center shrink-0">
                  {idx + 1}
                </span>
                <div className="space-y-0.5">
                  <div className="font-bold text-sm">{node.time}</div>
                  <p className="text-sm rc-muted leading-snug">{node.action}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 4. Quick Launchpads: High-Yield Roots & Largest Families */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rc-card rounded-3xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-lg font-bold">高频核心词根</h2>
            <button
              type="button"
              onClick={() => onNavigate('morphemes')}
              className="text-sm font-semibold text-amber-700 dark:text-amber-400 hover:underline cursor-pointer"
            >
              全部词素 →
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {topRoots.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => onSelectMorpheme(r.id)}
                className="text-left p-3.5 rounded-2xl rc-subtle border rc-border hover:border-amber-500 transition-colors cursor-pointer space-y-1"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="font-mono text-sm font-bold text-amber-700 dark:text-amber-300 truncate">
                    {r.display.split('/')[0].trim()}
                  </span>
                  <span className="text-xs font-semibold rc-muted tabular-nums shrink-0">{r.count}词</span>
                </div>
                <p className="text-sm rc-muted truncate">{r.meaning}</p>
              </button>
            ))}
          </div>
        </div>

        <div className="rc-card rounded-3xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-lg font-bold">优先推荐大词族</h2>
            <button
              type="button"
              onClick={() => onNavigate('derivatives')}
              className="text-sm font-semibold text-amber-700 dark:text-amber-400 hover:underline cursor-pointer"
            >
              全部词族 →
            </button>
          </div>
          <div className="space-y-2.5">
            {topFamilies.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => onJumpToFamily(f.id)}
                className="w-full text-left px-4 py-3 rounded-2xl rc-subtle border rc-border hover:border-amber-500 transition-colors flex items-center justify-between gap-3 cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="font-mono text-base font-bold shrink-0">{f.title}</span>
                  <span className="text-sm rc-muted truncate">{f.meaning}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-sm font-semibold text-amber-700 dark:text-amber-400 tabular-nums">
                    {f.count} 词
                  </span>
                  <BookOpen className="w-4 h-4 rc-muted" />
                </div>
              </button>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
