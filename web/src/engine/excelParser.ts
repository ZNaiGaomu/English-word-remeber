import { unzipSync, strFromU8 } from 'fflate';
import type { RawVocabInput } from './analyzer';

const HEADER_HINTS_1 = new Set(['word', 'words', 'english', 'vocab', 'vocabulary', '单词', '词汇', '英文', '词头', '拼写']);
const HEADER_HINTS_2 = new Set(['meaning', 'definition', 'definitions', 'translation', 'chinese', '释义', '解释', '中文', '翻译', '词义', '意思']);

const MAX_XML_UNCOMPRESSED_BYTES = 50 * 1024 * 1024; // 50 MB zip-bomb safety ceiling
const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

function colIndexFromRef(cellRef: string): number {
  const m = /^([A-Za-z]+)/.exec(cellRef || '');
  if (!m) return -1;
  let idx = 0;
  const letters = m[1].toUpperCase();
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1;
}

function normalizeZipPath(baseDir: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts = `${baseDir}/${target}`.split('/');
  const out: string[] = [];
  for (const p of parts) {
    if (!p || p === '.') continue;
    if (p === '..') out.pop();
    else out.push(p);
  }
  return out.join('/');
}

function getElementsByLocalName(parent: Document | Element, localName: string): Element[] {
  const result: Element[] = [];
  const all = parent.getElementsByTagName('*');
  for (let i = 0; i < all.length; i++) {
    const el = all[i];
    if (el.localName === localName) result.push(el);
  }
  return result;
}

function getDirectChildrenByLocalName(parent: Element, localName: string): Element[] {
  const result: Element[] = [];
  for (let i = 0; i < parent.children.length; i++) {
    const el = parent.children[i];
    if (el.localName === localName) result.push(el);
  }
  return result;
}

/**
 * Extract text strictly from direct <t> or <r>/<t> runs, ignoring <rPh> phonetic ruby guides.
 */
function extractRichText(el: Element): string {
  let out = '';
  for (let i = 0; i < el.children.length; i++) {
    const child = el.children[i];
    if (child.localName === 't') {
      out += child.textContent || '';
    } else if (child.localName === 'r') {
      for (let j = 0; j < child.children.length; j++) {
        const sub = child.children[j];
        if (sub.localName === 't') out += sub.textContent || '';
      }
    }
  }
  return out;
}

export function parseXlsxBytes(bytes: Uint8Array): [string, string][] {
  // Detect legacy binary OLE2 .xls signature (D0 CF 11 E0)
  if (bytes.length >= 4 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
    throw new Error('暂不支持旧版二进制 .xls 格式，请用 Excel / WPS 另存为 .xlsx 或 .csv 后再导入');
  }

  let unzipped: Record<string, Uint8Array>;
  try {
    unzipped = unzipSync(bytes, {
      filter(file) {
        const relevant =
          file.name === 'xl/sharedStrings.xml' ||
          file.name === 'xl/workbook.xml' ||
          file.name === 'xl/_rels/workbook.xml.rels' ||
          /^xl\/worksheets\/[^/]+\.xml$/i.test(file.name);
        if (!relevant) return false;
        if (file.originalSize > MAX_XML_UNCOMPRESSED_BYTES) {
          throw new Error(`工作表文件「${file.name}」解压体积超过 50MB 安全上限`);
        }
        return true;
      },
    });
  } catch (err) {
    if (err instanceof Error && err.message.includes('50MB')) throw err;
    throw new Error('无法解压 .xlsx 文件，请确认文件未损坏且未加密');
  }

  const parser = new DOMParser();

  // 1. Parse shared strings if present
  const sharedStrings: string[] = [];
  if (unzipped['xl/sharedStrings.xml']) {
    const ssDoc = parser.parseFromString(strFromU8(unzipped['xl/sharedStrings.xml']), 'application/xml');
    const siNodes = getElementsByLocalName(ssDoc, 'si');
    for (const si of siNodes) {
      sharedStrings.push(extractRichText(si));
    }
  }

  // 2. Resolve first worksheet via workbook.xml + rels, fallback to numeric sheetN.xml sort
  let sheetPath: string | null = null;
  if (unzipped['xl/workbook.xml'] && unzipped['xl/_rels/workbook.xml.rels']) {
    try {
      const wbDoc = parser.parseFromString(strFromU8(unzipped['xl/workbook.xml']), 'application/xml');
      const relsDoc = parser.parseFromString(strFromU8(unzipped['xl/_rels/workbook.xml.rels']), 'application/xml');
      const relMap = new Map<string, string>();
      for (const rel of getElementsByLocalName(relsDoc, 'Relationship')) {
        const id = rel.getAttribute('Id');
        const target = rel.getAttribute('Target');
        if (id && target) relMap.set(id, target);
      }
      const firstSheetEl = getElementsByLocalName(wbDoc, 'sheet')[0];
      if (firstSheetEl) {
        const rid = firstSheetEl.getAttributeNS(REL_NS, 'id') || firstSheetEl.getAttribute('r:id');
        const target = rid ? relMap.get(rid) : undefined;
        if (target) {
          const resolved = normalizeZipPath('xl', target);
          if (unzipped[resolved]) sheetPath = resolved;
        }
      }
    } catch {
      // fall through to numeric fallback
    }
  }

  if (!sheetPath) {
    const candidates = Object.keys(unzipped).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(n));
    candidates.sort((a, b) => {
      const na = Number(/sheet(\d+)\.xml$/i.exec(a)?.[1] || 0);
      const nb = Number(/sheet(\d+)\.xml$/i.exec(b)?.[1] || 0);
      return na - nb;
    });
    sheetPath = candidates[0] || Object.keys(unzipped).find((n) => /^xl\/worksheets\/.+\.xml$/i.test(n)) || null;
  }

  if (!sheetPath || !unzipped[sheetPath]) {
    throw new Error('未在 .xlsx 文件中检测到有效工作表');
  }

  // 3. Parse rows (Columns A & B, supporting both explicit r="A1" and sequential cells)
  const wsDoc = parser.parseFromString(strFromU8(unzipped[sheetPath]), 'application/xml');
  const rowNodes = getElementsByLocalName(wsDoc, 'row');
  const rows: [string, string][] = [];

  for (const rowEl of rowNodes) {
    const vals = new Map<number, string>();
    let nextCol = 0;
    const cells = getDirectChildrenByLocalName(rowEl, 'c');
    for (const c of cells) {
      const ref = c.getAttribute('r') || '';
      const col = ref ? colIndexFromRef(ref) : nextCol;
      nextCol = col + 1;
      if (col !== 0 && col !== 1) continue;

      const ctype = c.getAttribute('t');
      let val = '';
      if (ctype === 's') {
        const vEl = getDirectChildrenByLocalName(c, 'v')[0];
        if (vEl?.textContent) {
          const idx = Number(vEl.textContent.trim());
          if (Number.isInteger(idx) && idx >= 0 && idx < sharedStrings.length) {
            val = sharedStrings[idx];
          }
        }
      } else if (ctype === 'inlineStr') {
        const isEl = getDirectChildrenByLocalName(c, 'is')[0];
        val = extractRichText(isEl || c);
      } else {
        const vEl = getDirectChildrenByLocalName(c, 'v')[0];
        if (vEl?.textContent) val = vEl.textContent;
      }
      vals.set(col, val.trim());
    }
    const w = (vals.get(0) || '').replace(/\s+/g, ' ').trim();
    const d = (vals.get(1) || '').replace(/[\r\n]+/g, ' ').trim();
    if (w || d) rows.push([w, d]);
  }
  return rows;
}

export function decodeTextSmart(bytes: Uint8Array): string {
  // Detect BOMs: UTF-8, UTF-16LE (Excel Unicode Text), UTF-16BE
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    for (const enc of ['gb18030', 'gbk', 'utf-16le'] as const) {
      try {
        return new TextDecoder(enc).decode(bytes);
      } catch {
        // try next encoding
      }
    }
    return new TextDecoder('utf-8').decode(bytes);
  }
}

export function parseDelimitedText(text: string, delimiter: ',' | '\t'): [string, string][] {
  const rows: [string, string][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  const pushRow = () => {
    row.push(field);
    field = '';
    if (row.length >= 1) {
      const w = (row[0] || '').replace(/\s+/g, ' ').trim();
      const d = (row[1] || '').replace(/[\r\n]+/g, ' ').trim();
      if (w || d) rows.push([w, d]);
    }
    row = [];
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"' && field.length === 0) {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      pushRow();
    } else if (ch === '\n') {
      pushRow();
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    pushRow();
  }
  return rows;
}

export function buildRawVocabFromRows(rowsInput: [string, string][], bookName: string): RawVocabInput {
  let rows = rowsInput;
  let skippedHeader = false;
  if (rows.length > 0) {
    const c0 = rows[0][0].toLowerCase();
    const c1 = rows[0][1].toLowerCase();
    if (HEADER_HINTS_1.has(c0) || HEADER_HINTS_2.has(c1)) {
      rows = rows.slice(1);
      skippedHeader = true;
    }
  }

  const seen = new Map<string, number>();
  const duplicates: { word: string; firstRow: number; dupRow: number }[] = [];
  const entries = rows
    .filter(([w]) => Boolean(w))
    .map(([word, definition], i) => {
      const row = i + 1;
      const key = word.toLowerCase();
      const isDuplicate = seen.has(key);
      if (isDuplicate) {
        duplicates.push({ word, firstRow: seen.get(key)!, dupRow: row });
      } else {
        seen.set(key, row);
      }
      return { row, word, definition, isDuplicate };
    });

  if (entries.length === 0) {
    throw new Error('文件中没有解析到有效的单词行（请确认第 1 列为单词，第 2 列为释义）');
  }

  return { bookName, skippedHeader, duplicates, entries };
}

export async function parseExcelOrCsvFile(file: File): Promise<RawVocabInput> {
  const lowerName = file.name.toLowerCase();
  if (lowerName.endsWith('.xls')) {
    throw new Error('暂不支持旧版二进制 .xls 格式，请用 Excel / WPS 另存为 .xlsx 或 .csv 后再导入');
  }

  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let rows: [string, string][];

  if (lowerName.endsWith('.xlsx')) {
    rows = parseXlsxBytes(bytes);
  } else if (lowerName.endsWith('.csv') || lowerName.endsWith('.tsv') || lowerName.endsWith('.txt')) {
    const text = decodeTextSmart(bytes);
    const sample = text.slice(0, 4096);
    const delimiter: ',' | '\t' = lowerName.endsWith('.tsv')
      ? '\t'
      : lowerName.endsWith('.txt') && sample.split('\t').length >= sample.split(',').length
      ? '\t'
      : ',';
    rows = parseDelimitedText(text, delimiter);
  } else {
    throw new Error('不支持的文件格式，请上传 .xlsx、.csv 或 .tsv 文件');
  }

  const bookName = file.name.replace(/\.(xlsx|csv|tsv|txt)$/i, '');
  return buildRawVocabFromRows(rows, bookName);
}

function escapeHtmlText(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function escapeInlineJson(data: unknown): string {
  return JSON.stringify(data)
    .replace(/<\//g, '<\\/')
    .replace(/<!--/g, '<\\!--')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export interface OfflineProgressBundle {
  srsMap: Record<string, unknown>;
  notesMap: Record<string, string>;
  journalNotes: unknown[];
  activityLog?: Record<string, unknown>;
}

/**
 * Pure deterministic template injector:
 * - Strictly operates ONLY on the HTML prefix BEFORE the inline `<script type="module">` bundle
 *   so it can NEVER match or corrupt JavaScript code inside the app bundle.
 * - Uses dynamically constructed `<` (`String.fromCharCode(60)`) so the compiled JS never embeds
 *   literal HTML tags or comment markers that could interfere with single-file HTML parsing.
 */
export function injectBookIntoHtmlTemplate(
  templateHtml: string,
  book: unknown,
  bookName: string,
  progressBundle?: OfflineProgressBundle
): string {
  const payload = escapeInlineJson(book);
  const progressStmt = progressBundle
    ? `window.__ROOTCRAFT_PRELOADED_PROGRESS__=${escapeInlineJson(progressBundle)};`
    : '';
  const LT = String.fromCharCode(60);
  const openTag = `${LT}script id="rootcraft-preload">`;
  const closeTag = `${LT}/script>`;
  const injectTag = `${openTag}window.__ROOTCRAFT_PRELOADED__=${payload};${progressStmt}${closeTag}`;

  const modRe = new RegExp(`${LT}script\\b[^>]*\\btype=["']module["']`, 'i');
  const modMatch = modRe.exec(templateHtml);
  let prefix = modMatch ? templateHtml.slice(0, modMatch.index) : templateHtml;
  const rest = modMatch ? templateHtml.slice(modMatch.index) : '';

  const preloadTagRe = new RegExp(
    `${LT}script\\s+id=["']rootcraft-preload["'][^>]*>[\\s\\S]*?${LT}/script>`,
    'gi'
  );
  prefix = prefix.replace(preloadTagRe, '');

  const marker = `${LT}!--__ROOTCRAFT_PRELOAD__-->`;
  const closeHeadRe = new RegExp(`${LT}/head>`, 'i');
  if (prefix.includes(marker)) {
    prefix = prefix.replace(marker, () => injectTag);
  } else if (closeHeadRe.test(prefix)) {
    prefix = prefix.replace(closeHeadRe, () => `${injectTag}\n${LT}/head>`);
  } else {
    prefix = `${prefix}\n${injectTag}\n`;
  }

  const safeTitle = escapeHtmlText(`${bookName} · 词源工坊 RootCraft`);
  const titleRe = new RegExp(`${LT}title>[\\s\\S]*?${LT}/title>`, 'i');
  prefix = prefix.replace(titleRe, () => `${LT}title>${safeTitle}${LT}/title>`);
  return prefix + rest;
}

/**
 * DOM-native standalone HTML serializer: clones a root HTML element or parsed Document,
 * resets runtime UI state, replaces ONLY #rootcraft-preload via DOM APIs (zero regex over JS),
 * and returns a clean `<!doctype html>` string.
 */
export function serializeStandaloneDocument(
  docRoot: HTMLElement,
  book: unknown,
  bookName: string,
  progressBundle?: OfflineProgressBundle
): string {
  const clone = docRoot.cloneNode(true) as HTMLElement;
  clone.classList.remove('dark');
  const rootEl = clone.querySelector('#root');
  if (rootEl) rootEl.innerHTML = '';

  clone.querySelectorAll('script#rootcraft-preload').forEach((sc) => sc.remove());

  const head = clone.querySelector('head');
  if (head) {
    let titleEl = head.querySelector('title');
    if (!titleEl) {
      titleEl = document.createElement('title');
      head.appendChild(titleEl);
    }
    titleEl.textContent = `${bookName} · 词源工坊 RootCraft`;

    const preload = document.createElement('script');
    preload.id = 'rootcraft-preload';
    const progressStmt = progressBundle
      ? `window.__ROOTCRAFT_PRELOADED_PROGRESS__=${escapeInlineJson(progressBundle)};`
      : '';
    preload.textContent = `window.__ROOTCRAFT_PRELOADED__=${escapeInlineJson(book)};${progressStmt}`;
    const firstMod = head.querySelector('script[type="module"]');
    if (firstMod) {
      head.insertBefore(preload, firstMod);
    } else {
      head.insertBefore(preload, head.firstChild);
    }
  }

  return '<!doctype html>\n' + clone.outerHTML;
}

function isRunningAsStandaloneSingleFile(): boolean {
  const hasExternalScript = Array.from(document.querySelectorAll('script[src]')).some((s) =>
    Boolean(s.getAttribute('src'))
  );
  const hasExternalStyle = Array.from(document.querySelectorAll('link[rel="stylesheet"][href]')).some((l) =>
    Boolean(l.getAttribute('href'))
  );
  return !hasExternalScript && !hasExternalStyle;
}

/**
 * Export the current analyzed book as a 100% self-contained single-file offline HTML page.
 * - Standalone single-file HTML: mutates cloned DOM directly via DOM APIs (zero regex over JS bundle!).
 * - Hosted web build: fetches the clean compiled `./offline-shell.html` shell and injects safely before `<script type="module">`.
 */
export async function exportCurrentBookAsHtml(
  book: unknown,
  bookName: string,
  progressBundle?: OfflineProgressBundle
): Promise<void> {
  let fullHtml: string;

  if (isRunningAsStandaloneSingleFile()) {
    fullHtml = serializeStandaloneDocument(document.documentElement, book, bookName, progressBundle);
  } else {
    const resp = await fetch('./offline-shell.txt', { cache: 'no-cache' });
    if (!resp.ok) {
      throw new Error('未能加载离线打包外壳（offline-shell.txt），请确认已执行完整构建或使用 Python CLI 导出');
    }
    const shell = await resp.text();
    const LT = String.fromCharCode(60);
    if (!shell.includes('id="root"') || !shell.includes(`${LT}script`)) {
      throw new Error('离线打包外壳校验失败，请重新构建站点后重试');
    }
    fullHtml = injectBookIntoHtmlTemplate(shell, book, bookName, progressBundle);
  }

  const blob = new Blob([fullHtml], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${bookName}_词源工坊.html`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
