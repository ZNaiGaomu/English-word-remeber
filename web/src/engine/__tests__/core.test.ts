import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { analyzeVocabularyBook } from '../analyzer';
import { MINIMAL_PAIRS, PHONEMES, PHONEME_BY_SYMBOL, resolveWordIpa, tokenizeIpa } from '../phonetics';
import {
  buildRawVocabFromRows,
  decodeTextSmart,
  injectBookIntoHtmlTemplate,
  parseDelimitedText,
  parseXlsxBytes,
  serializeStandaloneDocument,
} from '../excelParser';
import {
  buildNotebookMarkdownExport,
  buildProgressBackupJson,
  computeStudyStreak,
  migrateLegacySrsMap,
  parseAndValidateSrsJson,
  parseProgressBackup,
  reviewSrsItem,
  toggleWordMastered,
} from '../../store/storage';
import { computeAlignedDiffMask } from '../../components/StandaloneStudio';
import {
  jumpExploreToIndex,
  popExploreNode,
  pushExploreNode,
  replaceTopExploreNode,
} from '../../store/exploreHistory';
import { detectSwipeDirection } from '../../utils/useSwipeNav';
import { alignColoredWordSpans } from '../../components/WordSpotlightModal';
import { buildAnalyzedXlsxBytes } from '../xlsxExporter';
import { computeSpeechTimeoutMs } from '../../utils/speech';
import { strFromU8, unzipSync } from 'fflate';

describe('MorphologicalAnalyzer (TS)', () => {
  it('accurately analyzes key regression words and produces deterministic canonical IDs', () => {
    const raw = buildRawVocabFromRows(
      [
        ['indebted', 'adj. 负债的；感激的'],
        ['paradise', 'n. 天堂'],
        ['dispatch', 'v. 派遣'],
        ['eminent', 'adj. 杰出的'],
        ['prominent', 'adj. 著名的'],
        ['eradicate', 'v. 根除'],
        ['average', 'n. 平均数 adj. 平均的'],
        ['transistor', 'n. 晶体管'],
        ['stance', 'n. 立场'],
        ['stable', 'adj. 稳定的'],
        ['secondary', 'adj. 次要的'],
        ['suitable', 'adj. 合适的'],
        ['executive', 'n. 经理 adj. 执行的'],
        ['encounter', 'v. 遭遇'],
        ['amend', 'v. 修正'],
        ['complement', 'n. 补充'],
        ['complement', 'v. 补足'],
      ],
      'regression'
    );
    const book = analyzeVocabularyBook(raw);
    const byId = new Map(book.words.map((w) => [w.id, w]));

    expect(byId.get('w:indebted')?.segments[0]?.morphemeId).toBe('pre:in_dir');
    expect(byId.get('w:eminent')?.familyId).toBe('root:min_jut');
    expect(byId.get('w:eradicate')?.familyId).toBe('root:radic');
    expect(byId.get('w:secondary')?.segments.at(-1)?.morphemeId).toBe('suf:ary_adj');
    expect(byId.get('w:suitable')?.familyId).toBe('base:suit');
    expect(byId.get('w:executive')?.formula).toContain('执行');
    expect(byId.get('w:encounter')?.formula).toContain('对抗');
    expect(byId.get('w:amend')?.familyId).toBe('root:pend_2');
    expect(byId.has('w:complement')).toBe(true);
    expect(byId.has('w:complement#2')).toBe(true);

    for (const id of ['w:paradise', 'w:dispatch', 'w:average', 'w:transistor', 'w:stance', 'w:stable']) {
      expect(byId.get(id)?.track).toBe('standalone');
    }
  });

  it('v3.0 classifies multi-root, affix+word, partial-affix (even without POS tags) and guards false positives', () => {
    const raw = buildRawVocabFromRows(
      [
        ['anniversary', 'n. 周年纪念日'],
        ['verdict', 'n. 裁决；结论'],
        ['participate', 'v. 参与'],
        ['remind', 'v. 提醒'],
        ['allowance', 'n. 津贴；补贴'],
        ['irritable', '易怒的'],
        ['vegetation', '植被'],
        ['bald', 'adj. 光秃的'],
        ['automate', 'v. 使自动化'],
        ['warrant', 'n. 授权令'],
        ['predator', 'n. 捕食者'],
      ],
      'v3-check'
    );
    const book = analyzeVocabularyBook(raw);
    const byId = new Map(book.words.map((w) => [w.id, w]));

    expect(book.meta.engineVersion).toBe('3.0.0-pure-code');
    expect(byId.get('w:anniversary')?.formationType).toBe('multi_root');
    expect(byId.get('w:verdict')?.formationType).toBe('multi_root');
    expect(byId.get('w:participate')?.formationType).toBe('multi_root');
    expect(byId.get('w:remind')?.formationType).toBe('affix_word');
    expect(byId.get('w:remind')?.familyId).toBe('base:mind');
    expect(byId.get('w:allowance')?.formationType).toBe('affix_word');
    expect(byId.get('w:allowance')?.familyId).toBe('base:allow');
    expect(byId.get('w:irritable')?.subType).toBe('partial_affix');
    expect(byId.get('w:irritable')?.segments.at(-1)?.morphemeId).toBe('suf:able');
    expect(byId.get('w:vegetation')?.subType).toBe('partial_affix');
    expect(byId.get('w:vegetation')?.segments.at(-1)?.morphemeId).toBe('suf:tion');
    expect(byId.get('w:bald')?.formationType).toBe('pure_standalone');
    expect(byId.get('w:automate')?.familyId).not.toBe('base:mate');
    expect(byId.get('w:warrant')?.familyId).not.toBe('base:war');
    expect(byId.get('w:predator')?.formationType).toBe('pure_standalone');
    expect(book.stats.derivativeTotal + book.stats.standaloneTotal).toBe(book.stats.total);
    expect((book.stats.partialAffixWords ?? 0) + (book.stats.pureStandaloneWords ?? 0)).toBe(book.stats.standaloneTotal);
  });

  it('maintains 100% word-for-word parity with Python default-book.json across all 1,771 CET-6 words', () => {
    const xlsxPath = path.resolve(__dirname, '../../../../input/学丞·晓艳英语六级高频单词.xlsx');
    const defaultJsonPath = path.resolve(__dirname, '../../../public/default-book.json');
    const pyBook = JSON.parse(fs.readFileSync(defaultJsonPath, 'utf-8'));
    const rows = parseXlsxBytes(new Uint8Array(fs.readFileSync(xlsxPath)));
    const tsBook = analyzeVocabularyBook(buildRawVocabFromRows(rows, pyBook.meta.bookName));

    expect(tsBook.meta.engineVersion).toBe('3.0.0-pure-code');
    expect(pyBook.meta.engineVersion).toBe('3.0.0-pure-code');
    expect(tsBook.words.length).toBe(pyBook.words.length);

    const diffs: string[] = [];
    for (let i = 0; i < tsBook.words.length; i++) {
      const tw = tsBook.words[i];
      const pw = pyBook.words[i];
      if (
        tw.id !== pw.id ||
        tw.track !== pw.track ||
        tw.subType !== pw.subType ||
        tw.formationType !== pw.formationType ||
        tw.familyId !== pw.familyId ||
        tw.formula !== pw.formula
      ) {
        diffs.push(
          `${tw.word}: TS(${tw.track}/${tw.subType}/${tw.formationType}/${tw.familyId}/${tw.formula}) vs PY(${pw.track}/${pw.subType}/${pw.formationType}/${pw.familyId}/${pw.formula})`
        );
      }
    }
    expect(diffs).toEqual([]);
  });
});

describe('fflate Excel / CSV / TSV parser & HTML exporter', () => {
  it('parses the real CET-6 .xlsx workbook cleanly', () => {
    const xlsxPath = path.resolve(__dirname, '../../../../input/学丞·晓艳英语六级高频单词.xlsx');
    const bytes = new Uint8Array(fs.readFileSync(xlsxPath));
    const rows = parseXlsxBytes(bytes);
    const raw = buildRawVocabFromRows(rows, 'CET6');
    expect(raw.entries.length).toBe(1771);
    expect(raw.entries[0].word.length).toBeGreaterThan(0);
  });

  it('rejects legacy binary .xls signature with clear Chinese message', () => {
    const ole2 = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0x00, 0x00]);
    expect(() => parseXlsxBytes(ole2)).toThrow(/\.xls/);
  });

  it('parses quoted CSV and TSV cleanly', () => {
    const csvRows = parseDelimitedText('word,meaning\r\n"respect","v. 尊重, 敬重"\r\n', ',');
    expect(csvRows).toEqual([
      ['word', 'meaning'],
      ['respect', 'v. 尊重, 敬重'],
    ]);
    const tsvRows = parseDelimitedText('单词\t释义\nexport\tv. 出口\n', '\t');
    expect(tsvRows).toEqual([
      ['单词', '释义'],
      ['export', 'v. 出口'],
    ]);
  });

  it('decodes UTF-8 BOM and UTF-16LE BOM text cleanly', () => {
    const utf8Bom = new Uint8Array([0xef, 0xbb, 0xbf, ...Buffer.from('单词,释义', 'utf-8')]);
    expect(decodeTextSmart(utf8Bom)).toBe('单词,释义');
    const utf16leBom = new Uint8Array([0xff, 0xfe, ...Buffer.from('单词\t释义', 'utf16le')]);
    expect(decodeTextSmart(utf16leBom)).toBe('单词\t释义');
  });

  it('injectBookIntoHtmlTemplate & serializeStandaloneDocument NEVER corrupt inline JS containing HTML tag literals across 3 round-trips', () => {
    const nastyModuleJs =
      'const a="<!--__ROOTCRAFT_PRELOAD__-->";const b="</head>";const c="<title>fake</title>";console.log(window.__ROOTCRAFT_PRELOADED__,a,b,c);';
    const shell =
      '<!doctype html><html><head><title>Default</title><!--__ROOTCRAFT_PRELOAD__-->' +
      `<script type="module" crossorigin>${nastyModuleJs}</script>` +
      '</head><body><div id="root"></div></body></html>';

    // Round 1 (hosted export from shell)
    const r1 = injectBookIntoHtmlTemplate(
      shell,
      { meta: { bookName: 'Test' }, words: [{ word: 'a', definition: '</script><!--x-->' }] },
      '</title><script>alert(1)</script> $&'
    );
    expect(r1).toContain(nastyModuleJs);
    expect((r1.match(/<\/script>/gi) || []).length).toBe(2);
    expect(r1).not.toContain('<script>alert(1)</script>');
    expect(r1).toContain('&lt;/title&gt;&lt;script&gt;alert(1)&lt;/script&gt; $&amp;');
    expect(r1).toContain('<\\/script><\\!--x-->');

    // Round 2 (re-exporting from Round 1 via DOM serializer, as happens inside standalone offline HTML!)
    const doc1 = new DOMParser().parseFromString(r1, 'text/html');
    doc1.documentElement.classList.add('dark');
    doc1.getElementById('root')!.innerHTML = '<div>rendered app</div>';
    const r2 = serializeStandaloneDocument(doc1.documentElement, { meta: { bookName: 'Book2' }, words: [] }, 'Book2');
    expect((r2.match(/<\/script>/gi) || []).length).toBe(2);
    expect((r2.match(/id="rootcraft-preload"/g) || []).length).toBe(1);
    expect(r2).toContain(nastyModuleJs);
    expect(r2).toContain('<title>Book2 · 词源工坊 RootCraft</title>');
    expect(r2).not.toContain('<div>rendered app</div>');
    expect(r2).not.toContain('class="dark"');

    // Round 3 (re-exporting again from Round 2!)
    const doc2 = new DOMParser().parseFromString(r2, 'text/html');
    const r3 = serializeStandaloneDocument(doc2.documentElement, { meta: { bookName: 'Book3' }, words: [] }, 'Book3');
    expect((r3.match(/<\/script>/gi) || []).length).toBe(2);
    expect(r3).toContain(nastyModuleJs);
    expect(r3).toContain('<title>Book3 · 词源工坊 RootCraft</title>');
  });
});

describe('SRS Storage, Migration & Validation', () => {
  it('toggleWordMastered immediately flips between mastered and learning in 1 click', () => {
    const r1 = toggleWordMastered(undefined, 'w:respect');
    expect(r1.status).toBe('mastered');
    expect(r1.interval).toBeGreaterThanOrEqual(4);

    const r2 = toggleWordMastered(r1, 'w:respect');
    expect(r2.status).toBe('learning');
    expect(r2.reps).toBe(0);
  });

  it('reviewSrsItem progresses SM-2 intervals accurately', () => {
    const first = reviewSrsItem(undefined, 'w:export', 3);
    expect(first.status).toBe('learning');
    expect(first.interval).toBe(1);
    const second = reviewSrsItem(first, 'w:export', 3);
    expect(second.status).toBe('mastered');
    expect(second.interval).toBe(4);
    const lapsed = reviewSrsItem(second, 'w:export', 1);
    expect(lapsed.status).toBe('learning');
    expect(lapsed.lapses).toBe(1);
  });

  it('migrates legacy row-based w_0001 IDs to stable w:canonical IDs', () => {
    const legacy = {
      w_0001: {
        itemId: 'w_0001',
        ease: 2.5,
        interval: 4,
        reps: 2,
        lapses: 0,
        dueAt: Date.now() + 86400_000,
        status: 'mastered' as const,
      },
    };
    const fakeWords = [
      { id: 'w:respect' },
    ] as Parameters<typeof migrateLegacySrsMap>[1];

    const { map, migrated } = migrateLegacySrsMap(legacy, fakeWords);
    expect(migrated).toBe(true);
    expect(map['w:respect']?.status).toBe('mastered');
    expect(map['w_0001']).toBeUndefined();
  });

  it('rejects malformed or empty progress JSON', () => {
    expect(() => parseAndValidateSrsJson('not json')).toThrow(/JSON/);
    expect(() => parseAndValidateSrsJson('[]')).toThrow(/格式不正确/);
    expect(() => parseAndValidateSrsJson('{}')).toThrow(/未检测到/);
    const ok = parseAndValidateSrsJson(JSON.stringify({ 'w:respect': { status: 'mastered', reps: 2 } }));
    expect(ok.count).toBe(1);
    expect(ok.records['w:respect'].status).toBe('mastered');
  });

  it('exports & parses v2 unified backup bundles (SRS + notes + activity) and computes study streak accurately', () => {
    const srs = { 'w:respect': toggleWordMastered(undefined, 'w:respect') };
    const notes = { 'w:respect': 're(回头) + spect(看) -> 尊敬' };
    const activity = {
      '2026-12-08': { reviewed: 12, mastered: 4 },
      '2026-12-09': { reviewed: 25, mastered: 8 },
      '2026-12-10': { reviewed: 15, mastered: 3 },
    };
    const json = buildProgressBackupJson(srs, notes, activity, 'CET6');
    const restored = parseProgressBackup(json);
    expect(restored.count).toBe(1);
    expect(restored.notes['w:respect']).toContain('尊敬');
    expect(restored.activity['2026-12-10'].reviewed).toBe(15);

    // Backwards-compatible with legacy v1 flat JSON
    const legacyRestored = parseProgressBackup(JSON.stringify(srs));
    expect(legacyRestored.count).toBe(1);
    expect(legacyRestored.notes).toEqual({});

    expect(computeStudyStreak(activity, new Date(2026, 11, 10))).toBe(3);
    expect(computeStudyStreak({ '2026-12-09': { reviewed: 5, mastered: 1 } }, new Date(2026, 11, 10))).toBe(1);
    expect(computeStudyStreak({ '2026-12-07': { reviewed: 5, mastered: 1 } }, new Date(2026, 11, 10))).toBe(0);
  });
});

describe('LCS Confusable Word Diff Alignment', () => {
  it('highlights only inserted/substituted letters rather than shifting the tail', () => {
    // thorough vs through: only index 2 ('o') is extra in 'thorough'
    const mask = computeAlignedDiffMask('thorough', 'through');
    const diffIndices = mask.map((v, i) => (v ? i : -1)).filter((i) => i >= 0);
    expect(diffIndices).toEqual([2]);

    // adapt vs adopt: only index 2 ('a') differs
    const mask2 = computeAlignedDiffMask('adapt', 'adopt');
    expect(mask2).toEqual([false, false, true, false, false]);
  });
});

describe('Phonetics KB, IPA Resolver & Tokenizer', () => {
  it('contains all 44 unique English IPA phonemes and valid minimal pairs', () => {
    expect(PHONEMES.length).toBe(44);
    expect(new Set(PHONEMES.map((p) => p.id)).size).toBe(44);
    expect(new Set(PHONEMES.map((p) => p.symbol)).size).toBe(44);
    expect(MINIMAL_PAIRS.length).toBeGreaterThanOrEqual(10);
    for (const pair of MINIMAL_PAIRS) {
      expect(PHONEMES.some((p) => p.id === pair.phonemeAId)).toBe(true);
      expect(PHONEMES.some((p) => p.id === pair.phonemeBId)).toBe(true);
    }
  });

  it('resolves dictionary, hyphenated, inflected, and G2P fallback words into clean phoneme tokens', () => {
    for (const word of ['respect', 'institution', 'thought', 'well-known', 'unrespectable', 'quantification']) {
      const ipa = resolveWordIpa(word);
      expect(ipa.length).toBeGreaterThan(0);
      const tokens = tokenizeIpa(ipa);
      const phonemeTokens = tokens.filter((t) => t.kind === 'vowel' || t.kind === 'consonant');
      expect(phonemeTokens.length).toBeGreaterThan(0);
      for (const tok of phonemeTokens) {
        expect(tok.phoneme).toBeDefined();
        expect(PHONEME_BY_SYMBOL.has(tok.text)).toBe(true);
      }
      // Every non-delimiter character in IPA must be cleanly recognized with zero dropped characters
      expect(tokens.map((t) => t.text).join('')).toBe(ipa.replace(/^\/+|\/+$/g, '').trim());
    }
  });
});

describe('Study Notebook Backup, Markdown Export & Dark Mode Guardrails', () => {
  it('round-trips journalNotes through v2 unified backup and exports clean Markdown handout', () => {
    const srs = {
      'w:respect': {
        ...toggleWordMastered(undefined, 'w:respect'),
        lapses: 2,
        starred: true,
      },
    };
    const notes = { 'w:respect': 're(回头) + spect(看) -> 尊敬' };
    const journal = [
      {
        id: 'nb_1',
        title: 'spect 词族总结',
        content: '## 重点\n- [[respect]] 回头看 -> 尊敬',
        category: 'root_law' as const,
        pinned: true,
        linkedWordIds: ['w:respect'],
        createdAt: 1700000000000,
        updatedAt: 1700000001000,
      },
    ];
    const json = buildProgressBackupJson(srs, notes, {}, 'CET6', journal);
    const parsed = parseProgressBackup(json);
    expect(parsed.journal.length).toBe(1);
    expect(parsed.journal[0].title).toBe('spect 词族总结');
    expect(parsed.journal[0].pinned).toBe(true);

    const wordsById = new Map([
      [
        'w:respect',
        {
          id: 'w:respect',
          row: 1,
          word: 'respect',
          canonical: 'respect',
          ipa: 'rɪˈspekt',
          definition: 'v./n. 尊敬',
          track: 'derivative' as const,
          subType: 'root_family' as const,
          familyId: 'root:spect',
          confidence: 0.95,
          segments: [],
          formula: 're + spect',
          bridge: '',
          method: '',
          confusables: [],
        },
      ],
    ]);
    const md = buildNotebookMarkdownExport('CET6', journal, notes, wordsById, srs);
    expect(md).toContain('# CET6 · 学习笔记本讲义');
    expect(md).toContain('📌 spect 词族总结');
    expect(md).toContain('| **respect** | /rɪˈspekt/ | v./n. 尊敬 | re(回头) + spect(看) -> 尊敬 |');
    expect(md).toContain('忘过2次');
  });

  it('enforces Tailwind v4 class-based dark mode and avoids hardcoded light body classes', () => {
    const css = fs.readFileSync(path.resolve(__dirname, '../../index.css'), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '');
    const html = fs.readFileSync(path.resolve(__dirname, '../../../index.html'), 'utf-8');
    expect(css).toContain('@custom-variant dark');
    expect(css).toContain('color-scheme: dark');
    expect(css).toContain('content-visibility: auto');
    expect(css).not.toContain('background-attachment: fixed');
    expect(css).not.toContain('backdrop-filter: blur');
    expect(html).not.toMatch(/<body[^>]*bg-\[#FAF8F5\]/i);
    expect(html).not.toMatch(/<body[^>]*text-\[#1C1917\]/i);
  });
});

describe('Exploration Trail History Stack', () => {
  it('pushes multi-hop word/morpheme trails, supports step-back/jump-to-origin, and replaces top on sibling cycle', () => {
    let stack = pushExploreNode([], { kind: 'word', id: 'w:institution', label: 'institution' });
    stack = pushExploreNode(stack, { kind: 'morpheme', id: 'root:sta', label: 'sta / stit' });
    stack = pushExploreNode(stack, { kind: 'word', id: 'w:substitute', label: 'substitute' });
    stack = pushExploreNode(stack, { kind: 'morpheme', id: 'pre:sub', label: 'sub-' });
    // Consecutive duplicate push is deduplicated
    expect(pushExploreNode(stack, { kind: 'morpheme', id: 'pre:sub', label: 'sub-' }).length).toBe(4);
    expect(stack.map((n) => n.label)).toEqual(['institution', 'sta / stit', 'substitute', 'sub-']);

    // Step back 1 level -> substitute
    stack = popExploreNode(stack);
    expect(stack.at(-1)?.id).toBe('w:substitute');

    // Sibling cycle replaces top without bloating drill-down history
    stack = replaceTopExploreNode(stack, { kind: 'word', id: 'w:constitute', label: 'constitute' });
    expect(stack.map((n) => n.label)).toEqual(['institution', 'sta / stit', 'constitute']);

    // Jump straight back to origin (index 0 -> institution)
    stack = jumpExploreToIndex(stack, 0);
    expect(stack).toEqual([{ kind: 'word', id: 'w:institution', label: 'institution' }]);
  });

  it('always preserves the origin node (index 0) even on 30+ hop rabbit-hole trails', () => {
    let stack = pushExploreNode([], { kind: 'word', id: 'w:origin', label: 'origin' });
    for (let i = 1; i <= 35; i++) {
      stack = pushExploreNode(stack, { kind: 'word', id: `w:hop${i}`, label: `hop${i}` });
    }
    expect(stack.length).toBe(25);
    expect(stack[0].id).toBe('w:origin');
    expect(stack.at(-1)?.id).toBe('w:hop35');
  });

  it('detects horizontal swipe direction accurately while ignoring vertical scroll', () => {
    expect(detectSwipeDirection(-90, 12)).toBe('left');
    expect(detectSwipeDirection(85, -18)).toBe('right');
    // Too short
    expect(detectSwipeDirection(-30, 5)).toBeNull();
    // Mostly vertical scroll (should NOT accidentally trigger card swipe)
    expect(detectSwipeDirection(-70, 90)).toBeNull();
  });
});

describe('v3.1 Alignment, Browser 3-Sheet Excel Exporter, Offline Progress & Speech Safety', () => {
  it('aligns colored word underline spans with ZERO failures across all 1,771 CET-6 words', () => {
    const defaultJsonPath = path.resolve(__dirname, '../../../public/default-book.json');
    const pyBook = JSON.parse(fs.readFileSync(defaultJsonPath, 'utf-8'));
    const failed: string[] = [];
    for (const w of pyBook.words) {
      if (!w.segments || w.segments.length === 0) continue;
      const spans = alignColoredWordSpans(w.word, w.segments);
      if (!spans) {
        failed.push(w.word);
      } else {
        expect(spans.map((s) => s.text).join('')).toBe(w.word);
      }
    }
    expect(failed).toEqual([]);
  });

  it('exports a valid 3-sheet .xlsx workbook purely in JS via fflate', () => {
    const raw = buildRawVocabFromRows(
      [
        ['imprison', 'v. 监禁'],
        ['pesticide', 'n. 杀虫剂'],
        ['catastrophe', 'n. 灾难'],
        ['bald', 'adj. 光秃的'],
      ],
      'MiniTest'
    );
    const book = analyzeVocabularyBook(raw);
    const bytes = buildAnalyzedXlsxBytes(book);
    const unzipped = unzipSync(bytes);
    expect(Object.keys(unzipped)).toContain('xl/worksheets/sheet1.xml');
    expect(Object.keys(unzipped)).toContain('xl/worksheets/sheet2.xml');
    expect(Object.keys(unzipped)).toContain('xl/worksheets/sheet3.xml');
    const s1 = strFromU8(unzipped['xl/worksheets/sheet1.xml']);
    const s2 = strFromU8(unzipped['xl/worksheets/sheet2.xml']);
    const wb = strFromU8(unzipped['xl/workbook.xml']);
    expect(wb).toContain('派生词分组');
    expect(wb).toContain('其他独立词');
    expect(wb).toContain('词素专学库');
    expect(s1).toContain('imprison');
    expect(s1).toContain('pesticide');
    expect(s2).toContain('catastrophe');
    expect(s2).toContain('bald');
  });

  it('embeds optional offline progress bundle safely and scales speech timeout for slow/long utterances', () => {
    const shell =
      '<!doctype html><html><head><title>T</title><!--__ROOTCRAFT_PRELOAD__--><script type="module">console.log(1)</script></head><body><div id="root"></div></body></html>';
    const out = injectBookIntoHtmlTemplate(shell, { meta: { bookName: 'B' } }, 'B', {
      srsMap: { 'w:imprison': { itemId: 'w:imprison', status: 'mastered' } },
      notesMap: { 'w:imprison': 'im + prison' },
      journalNotes: [],
    });
    expect(out).toContain('window.__ROOTCRAFT_PRELOADED_PROGRESS__=');
    expect((out.match(/<\/script>/gi) || []).length).toBe(2); // 1 preload + 1 module
    expect(computeSpeechTimeoutMs('telecommunications', 0.7)).toBeGreaterThan(4500);
    expect(computeSpeechTimeoutMs('cat', 1.0)).toBeGreaterThanOrEqual(2600);
  });
});
