/**
 * Pure client-side zero-dependency 3-sheet Excel (.xlsx) exporter powered by fflate.
 * Mirrors engine-py/rootcraft.py's 3-sheet layout:
 *   Sheet 1: 派生词分组
 *   Sheet 2: 其他独立词
 *   Sheet 3: 词素专学库
 */
import { strToU8, zipSync } from 'fflate';
import type { AnalyzedBook } from './types';
import { getFormationBadge } from './formationMeta';

const SUB_LABEL: Record<string, string> = {
  root_family: '核心词根族',
  base_chain: '词缀 + 单词',
  compound: '透明合成词',
  single_root: '单根精拆',
};

const MORPH_TYPE_LABEL: Record<string, string> = {
  prefix: '前缀',
  root: '词根',
  suffix: '后缀',
};

function escapeXml(raw: string): string {
  // Strip XML 1.0 illegal control characters while preserving tab/newline/CR
  const cleaned = String(raw ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  return cleaned
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colLetter(idx: number): string {
  let n = idx + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

type CellValue = string | number;

function buildWorksheetXml(rows: CellValue[][], colWidths: number[]): string {
  const colsXml = colWidths
    .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
    .join('');

  const rowsXml = rows
    .map((cells, rIdx) => {
      const rNum = rIdx + 1;
      const styleAttr = rIdx === 0 ? ' s="1"' : '';
      const cellsXml = cells
        .map((val, cIdx) => {
          const ref = `${colLetter(cIdx)}${rNum}`;
          if (typeof val === 'number' && Number.isFinite(val)) {
            return `<c r="${ref}"${styleAttr}><v>${val}</v></c>`;
          }
          const txt = String(val ?? '');
          // Guard against Excel formula injection by quoting strings cleanly as inlineStr (never formula)
          return `<c r="${ref}" t="inlineStr"${styleAttr}><is><t xml:space="preserve">${escapeXml(txt)}</t></is></c>`;
        })
        .join('');
      return `<row r="${rNum}">${cellsXml}</row>`;
    })
    .join('');

  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `<cols>${colsXml}</cols>` +
    `<sheetData>${rowsXml}</sheetData>` +
    '</worksheet>'
  );
}

/**
 * Build a complete 3-sheet .xlsx Uint8Array for any AnalyzedBook (pure client-side, offline).
 */
export function buildAnalyzedXlsxBytes(book: AnalyzedBook): Uint8Array {
  const wmap = new Map(book.words.map((w) => [w.id, w]));

  // Sheet 1: 派生词分组
  const sheet1Rows: CellValue[][] = [
    ['词族', '词族类型', '构词构成', '单词', '音标', '释义', '词素拆解公式', '词义演进桥梁'],
  ];
  for (const f of book.families) {
    for (const wid of f.wordIds) {
      const w = wmap.get(wid);
      if (!w) continue;
      sheet1Rows.push([
        `${f.title}（${f.meaning}）`,
        SUB_LABEL[w.subType] || w.subType,
        getFormationBadge(w).label,
        w.word,
        w.ipa ? `/${w.ipa}/` : '',
        w.definition,
        w.formula,
        w.bridge,
      ]);
    }
  }

  // Sheet 2: 其他独立词（含局部词缀提示）
  const sheet2Rows: CellValue[][] = [
    ['构词层级', '单词', '音标', '释义', '词缀特征公式', '词缀助记提示', '易混形近词'],
  ];
  for (const w of book.words) {
    if (w.track !== 'standalone') continue;
    const confs = w.confusables
      .map((cid) => wmap.get(cid)?.word)
      .filter((x): x is string => Boolean(x))
      .join(', ');
    sheet2Rows.push([
      getFormationBadge(w).label,
      w.word,
      w.ipa ? `/${w.ipa}/` : '',
      w.definition,
      w.formula || '',
      w.bridge || '',
      confs,
    ]);
  }

  // Sheet 3: 词素专学库
  const sheet3Rows: CellValue[][] = [
    ['类型', '词素及变体', '核心含义', '本词书词数', '助记说明', '本词书关联词'],
  ];
  const sortedMorphemes = [...book.morphemes]
    .filter((m) => m.count > 0)
    .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type) || a.display.localeCompare(b.display));
  for (const m of sortedMorphemes) {
    const allIds = [...m.wordIds, ...(m.partialWordIds || [])];
    const related = allIds
      .slice(0, 15)
      .map((id) => wmap.get(id)?.word)
      .filter((x): x is string => Boolean(x))
      .join(', ');
    sheet3Rows.push([
      MORPH_TYPE_LABEL[m.type] || m.type,
      m.display,
      m.meaning,
      m.count,
      m.mnemonic,
      related,
    ]);
  }

  const contentTypesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '</Types>';

  const rootRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '</Relationships>';

  const workbookXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheets>' +
    '<sheet name="派生词分组" sheetId="1" r:id="rId1"/>' +
    '<sheet name="其他独立词" sheetId="2" r:id="rId2"/>' +
    '<sheet name="词素专学库" sheetId="3" r:id="rId3"/>' +
    '</sheets>' +
    '</workbook>';

  const workbookRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>' +
    '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/>' +
    '<Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    '</Relationships>';

  const stylesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<fonts count="2">' +
    '<font><sz val="11"/><name val="Calibri"/></font>' +
    '<font><b/><sz val="11"/><name val="Calibri"/></font>' +
    '</fonts>' +
    '<fills count="3">' +
    '<fill><patternFill patternType="none"/></fill>' +
    '<fill><patternFill patternType="gray125"/></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FFF5F2EB"/></patternFill></fill>' +
    '</fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="2">' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>' +
    '</cellXfs>' +
    '</styleSheet>';

  const sheet1Xml = buildWorksheetXml(sheet1Rows, [28, 14, 14, 18, 18, 42, 36, 52]);
  const sheet2Xml = buildWorksheetXml(sheet2Rows, [14, 20, 18, 46, 30, 46, 24]);
  const sheet3Xml = buildWorksheetXml(sheet3Rows, [10, 28, 24, 12, 48, 48]);

  return zipSync(
    {
      '[Content_Types].xml': strToU8(contentTypesXml),
      '_rels/.rels': strToU8(rootRelsXml),
      'xl/workbook.xml': strToU8(workbookXml),
      'xl/_rels/workbook.xml.rels': strToU8(workbookRelsXml),
      'xl/styles.xml': strToU8(stylesXml),
      'xl/worksheets/sheet1.xml': strToU8(sheet1Xml),
      'xl/worksheets/sheet2.xml': strToU8(sheet2Xml),
      'xl/worksheets/sheet3.xml': strToU8(sheet3Xml),
    },
    { level: 6 }
  );
}

export function downloadAnalyzedXlsx(book: AnalyzedBook): void {
  const bytes = buildAnalyzedXlsxBytes(book);
  const blob = new Blob([bytes.buffer as ArrayBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${book.meta.bookName}_派生剖析分表.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
