import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { analyzeVocabularyBook } from '../analyzer';
import { buildRawVocabFromRows, parseXlsxBytes } from '../excelParser';
import type { AnalyzedBook } from '../types';

describe('Python <-> TypeScript 100% Full-Book Parity (1,771 CET-6 words)', () => {
  it('produces identical stats, word parses, families, and morpheme counts as engine-py', () => {
    const xlsxPath = path.resolve(__dirname, '../../../../input/学丞·晓艳英语六级高频单词.xlsx');
    const pyJsonPath = path.resolve(__dirname, '../../../public/default-book.json');

    const pyBook = JSON.parse(fs.readFileSync(pyJsonPath, 'utf-8')) as AnalyzedBook;
    const rows = parseXlsxBytes(new Uint8Array(fs.readFileSync(xlsxPath)));
    const raw = buildRawVocabFromRows(rows, pyBook.meta.bookName);
    const tsBook = analyzeVocabularyBook(raw);

    // 1. Exact stats parity
    expect(tsBook.stats).toEqual(pyBook.stats);

    // 2. Exact word-by-word parity across all 1,771 words
    expect(tsBook.words.length).toBe(pyBook.words.length);
    for (let i = 0; i < pyBook.words.length; i++) {
      const pyW = pyBook.words[i];
      const tsW = tsBook.words[i];
      expect(tsW.id).toBe(pyW.id);
      expect(tsW.track).toBe(pyW.track);
      expect(tsW.subType).toBe(pyW.subType);
      expect(tsW.familyId).toBe(pyW.familyId);
      expect(tsW.formula).toBe(pyW.formula);
      expect(tsW.bridge).toBe(pyW.bridge);
      expect(tsW.method).toBe(pyW.method);
      expect(tsW.ipa).toBe(pyW.ipa);
      expect(tsW.ipa?.length).toBeGreaterThan(0);
      expect(tsW.segments).toEqual(pyW.segments);
    }

    // 3. Exact family count & membership parity
    expect(tsBook.families.length).toBe(pyBook.families.length);
    const pyFamMap = new Map(pyBook.families.map((f) => [f.id, f]));
    for (const tsF of tsBook.families) {
      const pyF = pyFamMap.get(tsF.id);
      expect(pyF).toBeDefined();
      expect(tsF.wordIds).toEqual(pyF!.wordIds);
      expect(tsF.title).toBe(pyF!.title);
      expect(tsF.meaning).toBe(pyF!.meaning);
    }

    // 4. Exact morpheme counts parity
    expect(tsBook.morphemes.length).toBe(pyBook.morphemes.length);
    for (let i = 0; i < pyBook.morphemes.length; i++) {
      expect(tsBook.morphemes[i].id).toBe(pyBook.morphemes[i].id);
      expect(tsBook.morphemes[i].count).toBe(pyBook.morphemes[i].count);
    }
  });
});
