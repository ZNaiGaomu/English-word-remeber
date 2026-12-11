/**
 * RootCraft Pure-Code Client-Side Morphological Analyzer (Zero AI / 100% Deterministic).
 * Mirrors engine-py/analyzer.py using the exact same shared data/kb/*.json knowledge base.
 */
import prefixesData from '@kb/prefixes.json';
import rootsData from '@kb/roots.json';
import suffixesData from '@kb/suffixes.json';
import baseLexiconData from '@kb/base_lexicon.json';
import guardrailsData from '@kb/anti_false_positive.json';
import { resolveWordIpa } from './phonetics';
import type {
  AnalyzedBook,
  ConfusablePair,
  MorphemeItem,
  MorphemeSegment,
  WordEntry,
  WordFamily,
  WordFormationType,
  WordSubType,
} from './types';

interface RawPrefix {
  id: string;
  display: string;
  variants: { form: string; before?: string }[];
  meaning: string;
  bridge: string;
  category: string;
  origin: string;
  mnemonic: string;
}

interface RawRoot {
  id: string;
  display: string;
  variants: string[];
  meaning: string;
  origin: string;
  mnemonic: string;
  category: string;
  requiresAffix?: boolean;
}

interface RawSuffix {
  id: string;
  display: string;
  variants: string[];
  posEffect: string;
  meaning: string;
  bridge: string;
  category: string;
  mnemonic: string;
  shortGloss?: string;
  allowedPos?: string[];
  boundRootOnly?: boolean;
}

interface V3Rules {
  free_base_prefixes?: string[];
  free_base_short_allow?: string[];
  free_base_exclusions?: string[];
  partial_affix_prefixes?: string[];
  partial_affix_suffixes?: string[];
  partial_affix_no_pos_suffixes?: string[];
  partial_affix_exclusions?: string[];
  bound_root_only_suffixes?: string[];
  e_roots?: string[];
  a_roots?: string[];
}

const PREFIXES = prefixesData as RawPrefix[];
const ROOTS = rootsData as RawRoot[];
const SUFFIXES = suffixesData as RawSuffix[];
const BASE_LEXICON = baseLexiconData as Record<string, string>;
const NEVER_SPLIT = new Set((guardrailsData.never_split_words || []).map((w: string) => w.toLowerCase()));
const FORBIDDEN_COMPOUNDS = new Set(
  (guardrailsData.forbidden_compounds || []).filter((w: string) => !w.endsWith('_ok')).map((w: string) => w.toLowerCase())
);
const FREE_BASE_BLACKLIST = new Set((guardrailsData.free_base_blacklist || []).map((w: string) => w.toLowerCase()));
const V3_RULES = ((guardrailsData as { v3_rules?: V3Rules }).v3_rules || {}) as V3Rules;
const FREE_BASE_PREFIXES = new Set(V3_RULES.free_base_prefixes || []);
const FREE_BASE_SHORT_ALLOW = new Set((V3_RULES.free_base_short_allow || []).map((w) => w.toLowerCase()));
const FREE_BASE_EXCLUSIONS = new Set((V3_RULES.free_base_exclusions || []).map((w) => w.toLowerCase()));
const PARTIAL_AFFIX_PREFIXES = new Set(V3_RULES.partial_affix_prefixes || []);
const PARTIAL_AFFIX_SUFFIXES = new Set(V3_RULES.partial_affix_suffixes || []);
const PARTIAL_AFFIX_NO_POS_SUFFIXES = new Set((V3_RULES.partial_affix_no_pos_suffixes || []).map((w) => w.toLowerCase()));
const PARTIAL_AFFIX_EXCLUSIONS = new Set((V3_RULES.partial_affix_exclusions || []).map((w) => w.toLowerCase()));
const SHARED_E_ROOTS = new Set(V3_RULES.e_roots || []);
const SHARED_A_ROOTS = new Set(V3_RULES.a_roots || []);

const PARTIAL_STANDALONE_PREFIXES = new Set([
  'pre:un', 'pre:non', 'pre:dis', 'pre:mis', 'pre:pre', 'pre:anti', 'pre:auto',
  'pre:multi', 'pre:mono', 'pre:cata', 'pre:hypo', 'pre:hyper', 'pre:inter',
  'pre:intra', 'pre:super', 'pre:trans', 'pre:counter', 'pre:mini', 'pre:macro',
  'pre:pseudo', 'pre:semi', 'pre:hemi', 'pre:ultra', 'pre:extra', 'pre:meta',
  'pre:omni', 'pre:over', 'pre:under', 'pre:fore', 'pre:sub', 'pre:bi', 'pre:tri',
  'pre:bene', 'pre:mal', 'pre:out', 'pre:sur',
]);

const A_FREE_BASES = new Set([
  'rise', 'wake', 'sleep', 'live', 'side', 'head', 'broad', 'float', 'loud',
  'lone', 'like', 'cross', 'round', 'shore', 'part', 'way',
]);

const ROOT_EXCLUSIONS: Record<string, Set<string>> = {};
for (const [rid, ws] of Object.entries(guardrailsData.root_exclusions || {})) {
  ROOT_EXCLUSIONS[rid] = new Set((ws as string[]).map((w) => w.toLowerCase()));
}

const PREFIX_BY_ID = new Map(PREFIXES.map((p) => [p.id, p]));
const ROOT_BY_ID = new Map(ROOTS.map((r) => [r.id, r]));
const SUFFIX_BY_ID = new Map(SUFFIXES.map((s) => [s.id, s]));

const PREFIX_VARIANTS = PREFIXES.flatMap((p) =>
  p.variants.map((v) => ({
    form: v.form,
    before: v.before ? new RegExp(`^${v.before}`) : null,
    obj: p,
  }))
).sort((a, b) => b.form.length - a.form.length);

const SUFFIX_VARIANTS = SUFFIXES.flatMap((s) => s.variants.map((form) => ({ form, obj: s }))).sort(
  (a, b) => b.form.length - a.form.length
);

const ROOT_VARIANTS = ROOTS.flatMap((r) => r.variants.map((form) => ({ form, obj: r }))).sort(
  (a, b) => b.form.length - a.form.length
);

const NEG_STEMS = [
  'equal', 'convenien', 'stabil', 'capacit', 'accurac', 'abilit', 'justic', 'sensit', 'security',
  'complet', 'depend', 'valid', 'organic', 'formal', 'direct', 'visible', 'rational', 'regular',
  'moral', 'mortal', 'practical', 'tangible', 'definite', 'adequate', 'different', 'dispens',
  'tolerant', 'audible', 'credible', 'compatible', 'capable', 'accessible', 'eligible', 'edible',
  'flexible', 'humane', 'mature', 'moderate', 'partial', 'personal', 'possible', 'probable',
  'proper', 'pure', 'relevant', 'reversible', 'significant', 'soluble', 'sufficient', 'vulnerable',
  'active', 'accurate',
];

const DIR_IN_ADJ_STEMS = [
  'debt', 'flam', 'clin', 'form', 'spir', 'volv', 'jur', 'herent', 'herit',
  'fect', 'fluen', 'tense', 'tent', 'tact', 'terior', 'ternal', 'timate',
  'trinsic', 'tricate', 'coming', 'bound', 'born', 'door', 'land', 'side',
  'sight', 'stant', 'stinct',
];

const IN_DIR_FREE_BASES = [
  'debt', 'flame', 'form', 'spire', 'volve', 'jure', 'land', 'door', 'side',
  'sight', 'born', 'bound', 'come', 'put', 'take', 'grain', 'graft', 'vest',
  'voice', 'case', 'cage', 'close', 'cline', 'crease', 'prison',
];

const PRODUCTIVE_COMPOUND_PREFIXES: [string, string][] = [
  ['straight', '径直/坦率'], ['before', '在……之前'], ['common', '共同/普通'], ['counter', '反向/对应'],
  ['under', '在下方/不足/暗中'], ['forth', '向前'], ['whole', '整体/批量'], ['where', '在何处'],
  ['over', '过度/越过/上方'], ['fore', '在前/预先'], ['with', '向后/对抗'], ['down', '向下'],
  ['head', '首位/总部'], ['high', '高/重点'], ['land', '土地/陆地'], ['live', '活的/牲畜'],
  ['mile', '英里'], ['mini', '微型'], ['nick', '刻痕/外号'], ['pipe', '管道'], ['plat', '平坦'],
  ['safe', '安全'], ['self', '自我'], ['snap', '瞬间快拍'], ['spot', '点/聚光'], ['well', '良好/健康'],
  ['will', '意志'], ['non', '非/不'], ['out', '向外/超出'], ['sub', '次级/副'], ['off', '离开/衍生'],
  ['mis', '错误'], ['mid', '中间'], ['up', '向上'], ['by', '从旁/绕过'], ['in', '天生/向内'],
];

const HYBRID_LEFT: [string, string, string][] = (
  [
    ['bank', 'base:bank', '银行/资金'], ['main', 'root:man', '手/掌握'], ['manu', 'root:man', '手'],
    ['therm', 'root:therm', '热/温度'], ['thermo', 'root:therm', '热/温度'], ['carbo', 'base:carbon', '碳'],
    ['bureau', 'base:bureau', '官署/局'], ['demo', 'root:dem', '人民/大众'], ['hemi', 'pre:hemi', '半'],
    ['atmo', 'base:air', '蒸汽/大气'], ['loco', 'root:loc', '地方/位置'], ['metro', 'base:city', '母城/大都市'],
    ['acu', 'base:sharp', '针/尖'], ['eco', 'pre:eco', '生态'], ['ideo', 'base:idea', '观念/思想'],
    ['method', 'base:method', '方法'], ['arch', 'root:arch', '首位/建筑'], ['auto', 'pre:auto', '自动'],
    ['multi', 'pre:multi', '多'], ['homo', 'pre:homo', '相同'], ['proto', 'pre:proto', '原始'],
    ['mono', 'pre:mono', '单一'], ['stereo', 'base:stereo', '固定/刻板'], ['mal', 'pre:mal', '坏/不当'],
    ['bene', 'pre:bene', '好/有益'], ['equi', 'pre:equi', '相等'], ['tele', 'pre:co_extra', '远距离'],
    ['bio', 'root:bio', '生命'], ['geo', 'base:earth', '地球'], ['micro', 'pre:mini', '微小'],
    ['macro', 'base:large', '宏观'], ['psycho', 'base:mind', '心理'], ['socio', 'base:social', '社会'],
    ['chrono', 'root:chron', '时间'], ['hydro', 'root:hydr', '水'], ['photo', 'base:light', '光'],
    ['astro', 'base:star', '星辰'], ['cardio', 'base:heart', '心脏'], ['neuro', 'base:nerve', '神经'],
    ['philo', 'base:love', '爱'], ['anthropo', 'base:human', '人类'],
    ['pesti', 'base:pest', '害虫'],
  ] as [string, string, string][]
).sort((a, b) => b[0].length - a[0].length);

export function canonicalizeWord(raw: string): string {
  let s = raw.trim();
  s = s.replace(/\/-ise\b/i, '').replace(/\/-ize\b/i, '');
  if (s.toLowerCase().includes('(l)')) {
    s = s.replace(/\(l\)/gi, 'l');
  } else if (s.toLowerCase().includes('(ue)')) {
    s = s.replace(/\(ue\)/gi, 'ue');
  } else {
    s = s.replace(/\([^)]*\)/g, '');
  }
  return s.trim().toLowerCase();
}

export function extractCoreGloss(definition: string, maxLen = 24, stripParens = false): string {
  if (!definition) return '';
  let cleaned = definition
    .replace(/\b(?:adj|adv|prep|conj|pron|abbr|aux|det|int|num|art|vt|vi|n|v|a)\.\s*/g, '')
    .replace(/&/g, '')
    .trim();
  if (stripParens) {
    cleaned = cleaned.replace(/（[^）]*）/g, '').replace(/\([^)]*\)/g, '').replace(/^[；，,\s]+|[；，,\s]+$/g, '');
  }
  const parts = cleaned
    .split(/[；;]/)
    .map((p) => p.trim())
    .filter(Boolean);
  let out = '';
  for (const p of parts) {
    const cand = out ? `${out}；${p}` : p;
    if (cand.length <= maxLen) {
      out = cand;
    } else if (!out) {
      out = p.slice(0, maxLen);
      break;
    } else {
      break;
    }
  }
  return out.replace(/^[；，,\s]+|[；，,\s]+$/g, '');
}

function shortGlossForFormula(gloss: string, maxLen = 8): string {
  let s = (gloss || '').replace(/（[^）]*）/g, '').replace(/\([^)]*\)/g, '').trim();
  if (!s) s = (gloss || '').replace(/[（）]/g, '').trim();
  s = (s.split(/[，；;,/]/)[0] || '').trim();
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function detectPosTags(definition: string): string[] {
  const m = (definition || '').match(/\b(adj|adv|prep|conj|pron|abbr|vt|vi|n|v|a)\./g);
  return m ? m.map((x) => x.slice(0, -1)) : [];
}

function normalizePosTag(tag: string): string {
  if (tag === 'vt' || tag === 'vi' || tag === 'v') return 'v';
  if (tag === 'a' || tag === 'adj') return 'adj';
  return tag;
}

function isSuffixPosCompatible(
  sufObj: RawSuffix,
  sufForm: string,
  posTags: string[],
  definition: string,
  strictNoPos: boolean
): boolean {
  const allowed = sufObj.allowedPos;
  if (!allowed || allowed.length === 0) return true;
  if (posTags.length > 0) {
    return posTags.some((t) => allowed.includes(normalizePosTag(t)));
  }
  if (!strictNoPos) return true;
  if (PARTIAL_AFFIX_NO_POS_SUFFIXES.has(sufForm)) return true;
  const defClean = (definition || '').trim();
  if (allowed.includes('adj') && /的[；;，,\s）)]*$/.test(defClean)) return true;
  if (allowed.includes('adv') && /地[；;，,\s）)]*$/.test(defClean)) return true;
  return false;
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 2) return 3;
  let prev = Array.from({ length: lb + 1 }, (_, i) => i);
  for (let i = 1; i <= la; i++) {
    const curr = new Array<number>(lb + 1).fill(0);
    curr[0] = i;
    for (let j = 1; j <= lb; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    prev = curr;
  }
  return prev[lb];
}

function restoreBaseCandidates(stem: string, sufForm: string): string[] {
  const cands = [stem];
  if (!stem) return cands;
  cands.push(`${stem}e`);
  if (stem.endsWith('i')) cands.push(`${stem.slice(0, -1)}y`);
  if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2] && !'lsz'.includes(stem[stem.length - 1])) {
    cands.push(stem.slice(0, -1));
  }
  if (['ation', 'ative', 'ator', 'able', 'atory'].includes(sufForm) && stem.length >= 3) cands.push(`${stem}ate`);
  if (['ion', 'ive', 'or'].includes(sufForm) && stem.endsWith('t')) cands.push(`${stem}e`);
  if (['sion', 'sive'].includes(sufForm) && stem.endsWith('s')) {
    cands.push(`${stem.slice(0, -1)}d`, `${stem.slice(0, -1)}de`, `${stem.slice(0, -1)}t`);
  }
  if (sufForm === 'cy') cands.push(`${stem}t`, `${stem}te`);
  if (sufForm === 'ance' || sufForm === 'ancy') {
    cands.push(`${stem}ant`);
    if (stem.length >= 3) cands.push(`${stem}ate`);
  }
  if (sufForm === 'ence' || sufForm === 'ency') cands.push(`${stem}ent`);
  if (stem.endsWith('iz') || stem.endsWith('is')) cands.push(`${stem}e`);
  if (sufForm === 'ability' || sufForm === 'ibility') cands.push(`${stem}${sufForm.startsWith('a') ? 'able' : 'ible'}`);
  if (sufForm === 'ization' || sufForm === 'isation') cands.push(stem, `${stem}e`);
  if (sufForm === 'ification') cands.push(`${stem}y`, `${stem}ify`);
  if (stem.endsWith('ific')) cands.push(`${stem.slice(0, -2)}y`);
  if (stem.endsWith('if')) cands.push(`${stem}y`);
  return Array.from(new Set(cands.filter(Boolean)));
}

function peelPrefixes(word: string, posTags: string[], depth = 0): [MorphemeSegment[], string][] {
  const results: [MorphemeSegment[], string][] = [[[], word]];
  if (depth >= 2 || word.length < 4) return results;

  const isNegPos =
    posTags.some((t) => t === 'adj' || t === 'adv' || t === 'a') &&
    !posTags.some((t) => t === 'v' || t === 'vt' || t === 'vi');

  if (depth === 0 && word.startsWith('omit')) {
    results.push([[{ text: 'o', type: 'prefix', morphemeId: 'pre:ob', gloss: '离开/迎面' }], word.slice(1)]);
  }
  if (depth === 0 && word === 'ascertain') {
    const pAd = PREFIX_BY_ID.get('pre:ad');
    if (pAd) {
      results.push([[{ text: 'as', type: 'prefix', morphemeId: 'pre:ad', gloss: pAd.meaning }], word.slice(2)]);
    }
  }

  for (const { form, before, obj } of PREFIX_VARIANTS) {
    if (!word.startsWith(form)) continue;
    const rem = word.slice(form.length);
    if (rem.length < 3) continue;
    if (before && !before.test(rem)) continue;

    const isDirInStem = DIR_IN_ADJ_STEMS.some((k) => rem.startsWith(k));
    if (obj.id === 'pre:in_neg') {
      if (isDirInStem) continue;
      if (!isNegPos && !NEG_STEMS.some((k) => rem.startsWith(k))) continue;
    }
    if (obj.id === 'pre:in_dir' && isNegPos && !isDirInStem) {
      if (NEG_STEMS.some((k) => rem.startsWith(k))) continue;
    }
    if (form.length === 1 && depth > 0) continue;

    const seg: MorphemeSegment = { text: form, type: 'prefix', morphemeId: obj.id, gloss: obj.meaning };
    results.push([[seg], rem]);

    if (['ex', 'sus', 'tran', 'trans', 'di', 'dis'].includes(form) && !rem.startsWith('s')) {
      if ('ptci'.includes(rem[0] || '')) {
        results.push([[seg], `s${rem}`]);
      }
    }

    if (
      depth === 0 &&
      rem.length >= 5 &&
      ['un', 'in', 'im', 'ir', 'il', 're', 'de', 'dis', 'pre', 'co', 'sub', 'over', 'under', 'non', 'mis', 'inter', 'super', 'trans', 'ex', 'ad', 'ac', 'ap', 'af', 'al', 'ar', 'as', 'at', 'cor'].includes(form)
    ) {
      for (const [subSegs, subRem] of peelPrefixes(rem, posTags, 1)) {
        if (subSegs.length && subSegs[0].morphemeId !== obj.id) {
          results.push([[seg, ...subSegs], subRem]);
        }
      }
    }
  }

  if (depth === 0 && word.startsWith('transc') && word.length >= 8) {
    const pTr = PREFIX_BY_ID.get('pre:trans');
    if (pTr) {
      results.push([[{ text: 'tran(s)', type: 'prefix', morphemeId: 'pre:trans', gloss: pTr.meaning }], word.slice(4)]);
    }
  }
  return results;
}

function peelSuffixes(
  stem: string,
  posTags: string[],
  depth = 0,
  allowBoundOnly = false
): [string, MorphemeSegment[]][] {
  const results: [string, MorphemeSegment[]][] = [[stem, []]];
  if (depth >= 2 || stem.length < 4) return results;

  const isOnlyNoun = posTags.includes('n') && !posTags.some((t) => t === 'adj' || t === 'a');
  const isAdjPos = posTags.some((t) => t === 'adj' || t === 'a');
  const isOnlyAdj = isAdjPos && !posTags.includes('n');
  const isAdjPrimary = isOnlyAdj || (isAdjPos && posTags.length > 0 && (posTags[0] === 'adj' || posTags[0] === 'a'));

  for (const { form, obj } of SUFFIX_VARIANTS) {
    if (obj.boundRootOnly && !allowBoundOnly) continue;
    if (!stem.endsWith(form)) continue;
    if (obj.id === 'suf:al_n' && !isOnlyNoun) continue;
    if (obj.id === 'suf:al' && form === 'al' && isOnlyNoun) continue;
    if (obj.id === 'suf:ary_adj' && !isAdjPrimary) continue;
    if (obj.id === 'suf:ry' && ['ary', 'ory', 'atory', 'itory'].includes(form) && isAdjPrimary) continue;
    const rem = stem.slice(0, -form.length);
    if (rem.length < 2) continue;
    if (form.length === 1 && rem.length < 4) continue;
    const seg: MorphemeSegment = {
      text: form,
      type: 'suffix',
      morphemeId: obj.id,
      gloss: obj.shortGloss || obj.posEffect,
    };
    results.push([rem, [seg]]);
    if (depth === 0 && rem.length >= 5) {
      for (const [subCore, subSegs] of peelSuffixes(rem, posTags, 1, allowBoundOnly)) {
        if (subSegs.length && subSegs[0].morphemeId !== obj.id) {
          results.push([subCore, [...subSegs, seg]]);
        }
      }
    }
  }
  return results;
}

interface ParseCandidate {
  subType: WordSubType;
  formationType: WordFormationType;
  familyId: string | null;
  secondaryFamilyIds?: string[];
  confidence: number;
  segments: MorphemeSegment[];
  method: string;
}

function tryPrefixCompound(canonical: string, bookWords: Map<string, string>): ParseCandidate | null {
  if (NEVER_SPLIT.has(canonical) || FORBIDDEN_COMPOUNDS.has(canonical)) return null;

  if (canonical.includes('-')) {
    const parts = canonical.split('-').filter(Boolean);
    if (parts.length === 2) {
      const [left, right] = parts;
      const lPre = PREFIXES.find((p) => p.variants.some((v) => v.form.replace(/-$/, '') === left));
      const lGloss = lPre ? lPre.meaning : BASE_LEXICON[left] || bookWords.get(left) || left;
      const rGloss = BASE_LEXICON[right] || bookWords.get(right) || right;
      return {
        subType: 'compound',
        formationType: 'compound',
        familyId: lPre ? `comp:${left}` : 'comp:dual',
        confidence: 0.96,
        segments: [
          { text: left, type: lPre ? 'prefix' : 'base', morphemeId: lPre ? lPre.id : `base:${left}`, gloss: lGloss },
          { text: right, type: 'base', morphemeId: `base:${right}`, gloss: rGloss },
        ],
        method: 'hyphen_compound',
      };
    }
  }

  const ALLOWED_REST: Record<string, string[]> = {
    in: ['born', 'sight', 'put', 'come', 'door', 'land', 'take', 'side', 'mate', 'ward'],
    off: ['spring', 'set', 'beat', 'shore', 'side'],
    by: ['pass', 'stander', 'way', 'product'],
    up: ['hold', 'date', 'grade', 'rising', 'set', 'side', 'stairs', 'stream', 'town', 'ward', 'right', 'lift', 'load', 'roar'],
    sub: ['title', 'way', 'conscious', 'marine', 'set', 'group', 'urb', 'text'],
    non: ['sense', 'profit', 'stop', 'fiction', 'resident', 'violent'],
    mis: ['lead', 'fortune', 'take', 'use', 'understand', 'place', 'conduct', 'judge', 'trust', 'read', 'fit', 'fire', 'hap'],
    mid: ['night', 'day', 'way', 'term', 'point', 'field', 'land', 'summer', 'winter'],
    plat: ['form'],
    snap: ['shot'],
    nick: ['name'],
    where: ['by', 'as', 'abouts', 'fore', 'in', 'of', 'on', 'to', 'upon'],
    live: ['stock'],
    will: ['power'],
    mile: ['stone'],
    land: ['mark', 'scape', 'lord', 'slide', 'fill', 'mine'],
    pipe: ['line'],
    head: ['quarters', 'line', 'phone', 'ache', 'master', 'way'],
    high: ['light', 'way', 'land', 'tech'],
    spot: ['light'],
    safe: ['guard', 'ty', 'keep'],
  };

  for (const [prefStr, prefGloss] of PRODUCTIVE_COMPOUND_PREFIXES) {
    if (canonical.startsWith(prefStr) && canonical.length > prefStr.length + 2) {
      const rest = canonical.slice(prefStr.length);
      const restGloss = bookWords.get(rest) || BASE_LEXICON[rest];
      if (!restGloss || rest.length < 3) continue;
      if (ALLOWED_REST[prefStr] && !ALLOWED_REST[prefStr].includes(rest)) continue;

      const pObj = PREFIXES.find((p) => p.variants.some((v) => v.form === prefStr));
      const fam = ['over', 'under', 'fore', 'out', 'up', 'with', 'down'].includes(prefStr)
        ? `comp:${prefStr}`
        : 'comp:dual';
      return {
        subType: 'compound',
        formationType: 'compound',
        familyId: fam,
        confidence: 0.94,
        segments: [
          { text: prefStr, type: pObj ? 'prefix' : 'base', morphemeId: pObj ? pObj.id : `base:${prefStr}`, gloss: pObj ? pObj.meaning : prefGloss },
          { text: rest, type: 'base', morphemeId: `base:${rest}`, gloss: restGloss },
        ],
        method: 'prefix_compound',
      };
    }
  }
  return null;
}

function tryDualCompound(canonical: string, bookWords: Map<string, string>): ParseCandidate | null {
  if (NEVER_SPLIT.has(canonical) || FORBIDDEN_COMPOUNDS.has(canonical) || canonical.includes('-')) return null;
  if (canonical === 'pastime') {
    return {
      subType: 'compound',
      formationType: 'compound',
      familyId: 'comp:dual',
      confidence: 0.92,
      segments: [
        { text: 'pas(t)', type: 'base', morphemeId: 'base:past', gloss: '消磨/过去' },
        { text: 'time', type: 'base', morphemeId: 'base:time', gloss: '时间' },
      ],
      method: 'dual_compound',
    };
  }
  if (canonical === 'handicraft') {
    return {
      subType: 'compound',
      formationType: 'compound',
      familyId: 'comp:dual',
      confidence: 0.94,
      segments: [
        { text: 'handi', type: 'base', morphemeId: 'base:hand', gloss: '手工/手' },
        { text: 'craft', type: 'base', morphemeId: 'base:craft', gloss: '工艺/手艺' },
      ],
      method: 'dual_compound',
    };
  }
  if (canonical === 'lawsuit') {
    return {
      subType: 'compound',
      formationType: 'compound',
      familyId: 'comp:dual',
      confidence: 0.94,
      segments: [
        { text: 'law', type: 'base', morphemeId: 'base:law', gloss: '法律' },
        { text: 'suit', type: 'base', morphemeId: 'base:suit', gloss: '诉讼' },
      ],
      method: 'dual_compound',
    };
  }
  const SHORT_LEFT = new Set(['lay', 'set', 'law', 'air', 'sea', 'sun', 'key', 'pay', 'tax', 'war', 'web', 'net', 'eye', 'ear', 'arm', 'day', 'end', 'run', 'box', 'top', 'new', 'old', 'hot', 'low', 'big', 'red', 'ice', 'oil', 'gas']);
  const SHORT_RIGHT = new Set(['out', 'man', 'way', 'day', 'end', 'box', 'top', 'set', 'fit', 'cut', 'run', 'bus', 'law', 'war', 'tax', 'pay', 'net', 'web', 'key', 'map', 'bar', 'bag', 'bed', 'car', 'cup', 'hat', 'job', 'log', 'pad', 'pan', 'pen', 'pin', 'pot', 'rod', 'row', 'saw', 'tin', 'tip', 'tub', 'van']);
  const BAD_RIGHT = new Set([
    'ment', 'less', 'ness', 'able', 'ible', 'ship', 'hood', 'some', 'ward', 'wise', 'tion', 'sion',
    'ence', 'ance', 'ious', 'eous', 'ical', 'ally', 'ring', 'ting', 'sing', 'ling', 'king', 'wing',
    'land', 'ster', 'teen', 'fold', 'rate', 'mate', 'late', 'date', 'gate', 'fate', 'hate', 'state',
    'plate', 'rupt', 'script', 'meter', 'graph', 'scope', 'sphere', 'press', 'port', 'form', 'tract',
    'dict', 'duct', 'ject', 'miss', 'mit', 'pose', 'spect', 'vent', 'vert', 'vers',
  ]);

  for (let i = 3; i < canonical.length - 2; i++) {
    const left = canonical.slice(0, i);
    const right = canonical.slice(i);
    if (left.length === 3 && !SHORT_LEFT.has(left)) continue;
    if (right.length === 3 && !SHORT_RIGHT.has(right)) continue;
    if (BAD_RIGHT.has(right)) continue;
    const lg = BASE_LEXICON[left] || bookWords.get(left);
    const rg = BASE_LEXICON[right] || bookWords.get(right);
    if (lg && rg) {
      return {
        subType: 'compound',
        formationType: 'compound',
        familyId: 'comp:dual',
        confidence: 0.9,
        segments: [
          { text: left, type: 'base', morphemeId: `base:${left}`, gloss: lg },
          { text: right, type: 'base', morphemeId: `base:${right}`, gloss: rg },
        ],
        method: 'dual_compound',
      };
    }
  }
  return null;
}

function matchRootCore(core: string, fullWord: string, hasAffix: boolean): [RawRoot, string, number] | null {
  let best: [RawRoot, string, number] | null = null;
  for (const { form, obj } of ROOT_VARIANTS) {
    if (ROOT_EXCLUSIONS[obj.id]?.has(fullWord)) continue;
    if (obj.requiresAffix && !hasAffix) continue;
    let score = 0;
    if (core === form) score = 0.96;
    else if (core === `${form}e` && form.length >= 3) score = 0.94;
    else if (core === `${form}${form[form.length - 1]}` && form.length >= 3 && 'bdglmnprst'.includes(form[form.length - 1])) score = 0.92;
    else if (core.length === form.length + 1 && core.startsWith(form) && 'aeiou'.includes(core[core.length - 1])) score = 0.89;
    else if (
      core.length === form.length + 2 &&
      core.startsWith(form) &&
      form.length >= 4 &&
      ['at', 'it', 'ut', 'ul', 'in', 'en', 'er', 'or', 'is', 'ur', 'ic', 'ar'].includes(core.slice(form.length))
    ) score = 0.86;
    else if (form.length >= 4 && !core.endsWith('e') && form === `${core}e`) score = 0.9;

    if (score > 0) {
      const rank = score + Math.min(form.length, 8) * 0.015;
      if (!best || rank > best[2]) best = [obj, core, rank];
    }
  }
  return best;
}

function tryRootHybrid(canonical: string, posTags: string[]): ParseCandidate | null {
  for (const [left, lid, lgloss] of HYBRID_LEFT) {
    if (canonical.startsWith(left) && canonical.length > left.length + 2) {
      const rest = canonical.slice(left.length);
      for (const [core, sufSegs] of peelSuffixes(rest, posTags, 0, true)) {
        const m = matchRootCore(core, canonical, true);
        if (m) {
          const [rObj, rTxt] = m;
          const ltype = lid.startsWith('pre:') ? 'prefix' : lid.startsWith('root:') ? 'root' : 'base';
          const isMulti = ltype === 'root' && lid !== rObj.id;
          return {
            subType: 'root_family',
            formationType: isMulti ? 'multi_root' : 'full_root',
            familyId: rObj.id,
            secondaryFamilyIds: isMulti ? [lid] : undefined,
            confidence: 0.93,
            segments: [
              { text: left, type: ltype, morphemeId: lid, gloss: lgloss },
              { text: rTxt, type: 'root', morphemeId: rObj.id, gloss: rObj.meaning },
              ...sufSegs,
            ],
            method: 'hybrid_root',
          };
        }
        if (BASE_LEXICON[core] && core.length >= 4 && !FREE_BASE_BLACKLIST.has(core) && !FREE_BASE_EXCLUSIONS.has(canonical)) {
          const ltype = lid.startsWith('pre:') ? 'prefix' : lid.startsWith('root:') ? 'root' : 'base';
          const fam = lid.startsWith('root:') ? lid : `base:${core}`;
          return {
            subType: lid.startsWith('root:') ? 'root_family' : 'base_chain',
            formationType: lid.startsWith('root:') ? 'full_root' : 'affix_word',
            familyId: fam,
            confidence: 0.9,
            segments: [
              { text: left, type: ltype, morphemeId: lid, gloss: lgloss },
              { text: core, type: 'base', morphemeId: `base:${core}`, gloss: BASE_LEXICON[core] },
              ...sufSegs,
            ],
            method: 'hybrid_base',
          };
        }
      }
    }
  }
  return null;
}

function tryMultiRoot(canonical: string, posTags: string[]): ParseCandidate | null {
  if (NEVER_SPLIT.has(canonical) || canonical.includes('-') || canonical.includes(' ') || canonical.length < 7) {
    return null;
  }
  let best: ParseCandidate | null = null;
  let bestRank = -1;

  const prefOpts = peelPrefixes(canonical, posTags).filter(
    ([ps]) => ps.length === 0 || (ps.length === 1 && ps[0].text.length >= 2)
  );

  for (const [preSegs, remAfterPre] of prefOpts) {
    for (const [core, sufSegs] of peelSuffixes(remAfterPre, posTags, 0, true)) {
      if (core.length < 6) continue;
      for (let i = 3; i <= core.length - 3; i++) {
        const left = core.slice(0, i);
        const right = core.slice(i);
        if (left.length < 4 && right.length < 4) continue;
        const m1 = matchRootCore(left, canonical, true);
        if (!m1) continue;
        const m2 = matchRootCore(right, canonical, true);
        if (!m2) continue;
        const [r1, t1, rk1] = m1;
        const [r2, t2, rk2] = m2;
        if (r1.id === r2.id) continue;
        // Require high-precision match on both roots (exact or connecting vowel on left, exact/+e on right)
        const raw1 = rk1 - Math.min(t1.length, 8) * 0.015;
        const raw2 = rk2 - Math.min(t2.length, 8) * 0.015;
        if (raw1 < 0.87 || raw2 < 0.89) continue;

        const totalRank = rk1 + rk2 + (preSegs.length ? 0.02 : 0) + (sufSegs.length ? 0.02 : 0);
        if (totalRank > bestRank) {
          bestRank = totalRank;
          best = {
            subType: 'root_family',
            formationType: 'multi_root',
            familyId: r2.id,
            secondaryFamilyIds: [r1.id],
            confidence: 0.93,
            segments: [
              ...preSegs,
              { text: t1, type: 'root', morphemeId: r1.id, gloss: r1.meaning },
              { text: t2, type: 'root', morphemeId: r2.id, gloss: r2.meaning },
              ...sufSegs,
            ],
            method: 'multi_root',
          };
        }
      }
    }
  }
  return best;
}

function tryBoundRoot(canonical: string, posTags: string[]): ParseCandidate | null {
  if (NEVER_SPLIT.has(canonical) || canonical.includes('-') || canonical.includes(' ')) return null;

  let bestParse: ParseCandidate | null = null;
  let bestRank = -1;

  for (const [preSegs, remAfterPre] of peelPrefixes(canonical, posTags)) {
    for (const [core, sufSegs] of peelSuffixes(remAfterPre, posTags, 0, true)) {
      const hasAffix = preSegs.length > 0 || sufSegs.length > 0;
      const m = matchRootCore(core, canonical, hasAffix);
      if (!m) continue;
      const [rObj, rootTxt, matchRank] = m;
      let penalty = 0;
      if (preSegs.some((ps) => ps.text.length === 1)) {
        const p0 = preSegs[0].text;
        if (p0 === 'e' && SHARED_E_ROOTS.has(rObj.id)) penalty += 0.01;
        else if (p0 === 'a' && SHARED_A_ROOTS.has(rObj.id)) penalty += 0.01;
        else if (p0 === 'o' && rObj.id === 'root:mit') penalty += 0.01;
        else penalty += 0.2;
      }
      if (preSegs.length === 2) penalty += 0.015;
      const bonus = (preSegs.length ? 0.04 : 0) + (sufSegs.length ? 0.02 : 0);
      const totalRank = matchRank + bonus - penalty;
      if (totalRank > bestRank) {
        bestRank = totalRank;
        let dispRoot = rootTxt;
        const preLen = preSegs.reduce((acc, p) => acc + p.text.replace('(s)', '').length, 0);
        if (preSegs.length && !canonical.slice(preLen).startsWith(rootTxt) && rootTxt.startsWith('s')) {
          dispRoot = `(s)${rootTxt.slice(1)}`;
        }
        const conf = Math.min(0.98, Math.max(0.7, matchRank - penalty));
        bestParse = {
          subType: 'root_family',
          formationType: 'full_root',
          familyId: rObj.id,
          confidence: Math.round(conf * 1000) / 1000,
          segments: [
            ...preSegs,
            { text: dispRoot, type: 'root', morphemeId: rObj.id, gloss: rObj.meaning },
            ...sufSegs,
          ],
          method: 'bound_root',
        };
      }
    }
  }

  if (!bestParse || bestParse.confidence < 0.82) {
    const hyb = tryRootHybrid(canonical, posTags);
    if (hyb) return hyb;
  }
  return bestParse && bestParse.confidence >= 0.78 ? bestParse : null;
}

function tryFreeBase(
  canonical: string,
  posTags: string[],
  definition: string,
  bookWords: Map<string, string>
): ParseCandidate | null {
  if (
    NEVER_SPLIT.has(canonical) ||
    FREE_BASE_EXCLUSIONS.has(canonical) ||
    canonical.includes('-') ||
    canonical.includes(' ') ||
    canonical.length < 5
  ) {
    return null;
  }

  let best: ParseCandidate | null = null;
  let bestScore = -1;

  const prefOpts: [MorphemeSegment[], string][] = [[[], canonical]];
  for (const [preSegs, rem] of peelPrefixes(canonical, posTags)) {
    if (preSegs.length === 1) {
      const p0 = preSegs[0];
      const mid = p0.morphemeId;
      if (p0.text.length >= 2) {
        if (FREE_BASE_PREFIXES.has(mid)) {
          prefOpts.push([preSegs, rem]);
        } else if (mid === 'pre:in_dir' && IN_DIR_FREE_BASES.some((k) => rem.startsWith(k))) {
          prefOpts.push([preSegs, rem]);
        }
      } else if (p0.text === 'a' && mid === 'pre:a_on' && A_FREE_BASES.has(rem)) {
        prefOpts.push([preSegs, rem]);
      }
    }
  }

  for (const [preSegs, remAfterPre] of prefOpts) {
    for (const [core, sufSegs] of peelSuffixes(remAfterPre, posTags, 0, false)) {
      if (!preSegs.length && !sufSegs.length) continue;
      const sufForm = sufSegs[0]?.text || '';
      const outerSuf = sufSegs.length ? SUFFIX_BY_ID.get(sufSegs[sufSegs.length - 1].morphemeId) : undefined;
      if (outerSuf && !isSuffixPosCompatible(outerSuf, sufSegs[sufSegs.length - 1].text, posTags, definition, false)) {
        continue;
      }

      for (const base of restoreBaseCandidates(core, sufForm)) {
        if (base === canonical || base.length < 3 || FREE_BASE_BLACKLIST.has(base)) continue;
        const inBook = bookWords.has(base);
        const inLex = Boolean(BASE_LEXICON[base]);
        if (!inBook && !inLex) continue;

        const isShortWhitelisted = FREE_BASE_SHORT_ALLOW.has(base);
        if (base.length === 3 && !isShortWhitelisted) continue;
        if (!preSegs.length && sufSegs.length === 1 && ['er', 'or', 'ar', 'al', 'ic', 'y', 'en', 'ed'].includes(sufForm) && !inBook && base.length <= 5 && !isShortWhitelisted) {
          continue;
        }
        if (preSegs.length && !sufSegs.length && !inBook && base.length <= 5 && !isShortWhitelisted) {
          continue;
        }
        const isWhitelistedInDir = Boolean(
          preSegs.length && preSegs[0].morphemeId === 'pre:in_dir' && IN_DIR_FREE_BASES.includes(base)
        );
        if (preSegs.length && sufSegs.length && !inBook && base.length <= 5 && !isWhitelistedInDir && !isShortWhitelisted) {
          continue;
        }

        const gloss = BASE_LEXICON[base] || bookWords.get(base)!;
        const score =
          0.8 +
          (inBook ? 0.12 : 0) +
          (preSegs.length && sufSegs.length ? 0.025 : 0) +
          Math.min(base.length, 8) * 0.02;
        if (score > bestScore) {
          bestScore = score;
          let dispCore = core;
          const preLen = preSegs.reduce((acc, p) => acc + p.text.replace('(s)', '').length, 0);
          if (preSegs.length && !canonical.slice(preLen).startsWith(core) && core.startsWith('s')) {
            dispCore = `(s)${core.slice(1)}`;
          }
          best = {
            subType: 'base_chain',
            formationType: 'affix_word',
            familyId: `base:${base}`,
            confidence: Math.round(Math.min(0.96, score) * 1000) / 1000,
            segments: [...preSegs, { text: dispCore, type: 'base', morphemeId: `base:${base}`, gloss }, ...sufSegs],
            method: 'free_base',
          };
        }
      }
    }
  }
  return best;
}

function tryPartialAffix(canonical: string, posTags: string[], definition: string): ParseCandidate | null {
  if (
    NEVER_SPLIT.has(canonical) ||
    PARTIAL_AFFIX_EXCLUSIONS.has(canonical) ||
    canonical.length < 6 ||
    !/^[a-z]+$/.test(canonical)
  ) {
    return null;
  }

  let best: ParseCandidate | null = null;
  let bestScore = -1;

  const prefOpts: [MorphemeSegment[], string][] = [[[], canonical]];
  for (const [preSegs, rem] of peelPrefixes(canonical, posTags)) {
    if (preSegs.length !== 1) continue;
    const p0 = preSegs[0];
    if (!PARTIAL_AFFIX_PREFIXES.has(p0.morphemeId)) continue;
    if (p0.text.length < 2) continue;
    if (p0.text.length === 2 && rem.length < 5) continue;
    if (p0.text.length >= 3 && rem.length < 4) continue;
    prefOpts.push([preSegs, rem]);
  }

  for (const [preSegs, remAfterPre] of prefOpts) {
    const sufOpts: [string, MorphemeSegment[]][] = [[remAfterPre, []]];
    for (const [stem, sufSegs] of peelSuffixes(remAfterPre, posTags, 0, false)) {
      if (sufSegs.length !== 1) continue;
      const s0 = sufSegs[0];
      if (!PARTIAL_AFFIX_SUFFIXES.has(s0.morphemeId)) continue;
      const sObj = SUFFIX_BY_ID.get(s0.morphemeId);
      if (!sObj) continue;
      if (!isSuffixPosCompatible(sObj, s0.text, posTags, definition, true)) continue;
      if (s0.text.length <= 2 && stem.length < 4) continue;
      if (s0.text.length >= 3 && stem.length < 3) continue;
      sufOpts.push([stem, sufSegs]);
    }

    for (const [stem, sufSegs] of sufOpts) {
      if (!preSegs.length && !sufSegs.length) continue;
      // Prefix-only partial hints require an unambiguous semantic prefix (avoid ambiguous 2-letter Latin prefixes alone)
      if (preSegs.length && !sufSegs.length && !PARTIAL_STANDALONE_PREFIXES.has(preSegs[0].morphemeId)) {
        continue;
      }
      // Require stem to contain at least one vowel (prevents consonant-only residue)
      if (!/[aeiouy]/.test(stem)) continue;

      const preLen = preSegs.reduce((a, p) => a + p.text.length, 0);
      const sufLen = sufSegs.reduce((a, s) => a + s.text.length, 0);
      const score =
        (preSegs.length && sufSegs.length ? 0.78 : sufSegs.length ? 0.72 : 0.68) +
        Math.min(sufLen, 6) * 0.015 +
        Math.min(preLen, 5) * 0.01;
      if (score > bestScore) {
        bestScore = score;
        best = {
          subType: 'partial_affix',
          formationType: 'partial_affix',
          familyId: null,
          confidence: Math.round(Math.min(0.86, score) * 1000) / 1000,
          segments: [
            ...preSegs,
            { text: stem, type: 'stem', morphemeId: '', gloss: '词干·整体记' },
            ...sufSegs,
          ],
          method: 'partial_affix',
        };
      }
    }
  }
  return best;
}

function buildFormulaAndBridge(definition: string, segments: MorphemeSegment[], subType: WordSubType): [string, string] {
  const coreDef = extractCoreGloss(definition);
  const formula = segments
    .map((s) => {
      const sg = shortGlossForFormula(s.gloss);
      return sg ? `${s.text}(${sg})` : s.text;
    })
    .join(' + ');

  const prefixes = segments.filter((s) => s.type === 'prefix');
  const roots = segments.filter((s) => s.type === 'root');
  const bases = segments.filter((s) => s.type === 'base');
  const stems = segments.filter((s) => s.type === 'stem');
  const suffixes = segments.filter((s) => s.type === 'suffix');

  const prePhrase = (p: MorphemeSegment) => PREFIX_BY_ID.get(p.morphemeId)?.bridge || shortGlossForFormula(p.gloss);
  const sufPhrase = (s: MorphemeSegment) => SUFFIX_BY_ID.get(s.morphemeId)?.bridge || shortGlossForFormula(s.gloss);

  if (subType === 'partial_affix' || stems.length) {
    const stemTxt = stems[0]?.text || '';
    if (prefixes.length && suffixes.length) {
      return [
        formula,
        `含前缀（${prefixes.map(prePhrase).join(' + ')}）与后缀（${suffixes.map(sufPhrase).join('、')}）线索，中间词干「${stemTxt}」建议结合释义「${coreDef}」整体记忆`,
      ];
    }
    if (prefixes.length) {
      return [
        formula,
        `含前缀（${prefixes.map(prePhrase).join(' + ')}）方向提示，剩余词干「${stemTxt}」建议结合释义「${coreDef}」整体记忆`,
      ];
    }
    if (suffixes.length) {
      return [
        formula,
        `含后缀（${suffixes.map(sufPhrase).join('、')}）词性提示，前半词干「${stemTxt}」建议结合释义「${coreDef}」整体记忆`,
      ];
    }
    return [formula, `词缀特征提示 → 「${coreDef}」`];
  }

  if (subType === 'compound') {
    const parts = segments.map((s) => shortGlossForFormula(s.gloss, 10));
    const literal =
      parts.length === 2
        ? `由「${parts[0]}」与「${parts[1]}」组合而成`
        : `由${parts.map((m) => `「${m}」`).join(' + ')}组合而成`;
    return [formula, coreDef ? `${literal} → 引申为「${coreDef}」` : literal];
  }

  if (roots.length >= 2) {
    const rDesc = roots.map((r) => `「${shortGlossForFormula(r.gloss, 10)}」`).join(' + ');
    const extra = [
      prefixes.length ? `前缀（${prefixes.map(prePhrase).join(' + ')}）` : '',
      suffixes.length ? `后缀（${suffixes.map(sufPhrase).join('、')}）` : '',
    ]
      .filter(Boolean)
      .join('与');
    return [
      formula,
      extra
        ? `双词根${rDesc}结合${extra} → 组合派生为「${coreDef}」`
        : `双词根${rDesc}直接复合 → 引申为「${coreDef}」`,
    ];
  }

  if (roots.length) {
    const coreSem = `「${roots.map((r) => shortGlossForFormula(r.gloss, 12)).join(' / ')}」`;
    if (prefixes.length && suffixes.length) {
      return [formula, `${prefixes.map(prePhrase).join(' + ')} + 词根${coreSem}（${suffixes.map(sufPhrase).join('、')}）→ 引申为「${coreDef}」`];
    }
    if (prefixes.length) {
      return [formula, `${prefixes.map(prePhrase).join(' + ')} + 词根${coreSem} → 组合意象引申为「${coreDef}」`];
    }
    if (suffixes.length) {
      return [formula, `词根${coreSem} + ${suffixes.map(sufPhrase).join('、')} → 派生出「${coreDef}」`];
    }
    return [formula, `核心词根${coreSem}直接构词 → 表示「${coreDef}」`];
  }

  if (bases.length) {
    const baseG = shortGlossForFormula(bases[0].gloss, 12);
    if (prefixes.length && suffixes.length) {
      return [formula, `词基「${baseG}」加前缀（${prefixes.map(prePhrase).join(' + ')}）与后缀（${suffixes.map(sufPhrase).join('、')}）→ 派生为「${coreDef}」`];
    }
    if (prefixes.length) {
      const pStr = prefixes.map(prePhrase).join(' + ');
      if (['pre:un', 'pre:in_neg', 'pre:non', 'pre:dis'].includes(prefixes[0].morphemeId)) {
        return [formula, `词基「${baseG}」加否定前缀（${pStr}）→ 词义取反为「${coreDef}」`];
      }
      return [formula, `词基「${baseG}」加前缀（${pStr}）→ 词义延伸为「${coreDef}」`];
    }
    if (suffixes.length) {
      return [formula, `词基「${baseG}」经${suffixes.map(sufPhrase).join('、')} → 派生为「${coreDef}」`];
    }
    return [formula, `核心词基「${baseG}」→ 「${coreDef}」`];
  }

  return [formula, `构词组合 → 「${coreDef}」`];
}

export interface RawVocabInput {
  bookName: string;
  skippedHeader: boolean;
  duplicates: { word: string; firstRow: number; dupRow: number }[];
  entries: { row: number; word: string; definition: string; isDuplicate?: boolean }[];
}

export function analyzeVocabularyBook(input: RawVocabInput): AnalyzedBook {
  const bookWords = new Map<string, string>();
  for (const e of input.entries) {
    const c = canonicalizeWord(e.word);
    if (c && !bookWords.has(c)) {
      bookWords.set(c, extractCoreGloss(e.definition, 14, true));
    }
  }

  const canonCounts = new Map<string, number>();
  const analyzed: WordEntry[] = input.entries.map((e) => {
    const canon = canonicalizeWord(e.word);
    const posTags = detectPosTags(e.definition);
    const derivRes =
      tryPrefixCompound(canon, bookWords) ||
      tryBoundRoot(canon, posTags) ||
      tryMultiRoot(canon, posTags) ||
      tryDualCompound(canon, bookWords) ||
      tryFreeBase(canon, posTags, e.definition, bookWords);

    let id: string;
    if (canon) {
      const occ = (canonCounts.get(canon) || 0) + 1;
      canonCounts.set(canon, occ);
      id = occ === 1 ? `w:${canon}` : `w:${canon}#${occ}`;
    } else {
      id = `w:row_${e.row}`;
    }
    const ipa = resolveWordIpa(canon);
    if (derivRes) {
      const [formula, bridge] = buildFormulaAndBridge(e.definition, derivRes.segments, derivRes.subType);
      return {
        id,
        row: e.row,
        word: e.word,
        canonical: canon,
        ipa,
        definition: e.definition,
        isDuplicate: Boolean(e.isDuplicate),
        track: 'derivative',
        subType: derivRes.subType,
        formationType: derivRes.formationType,
        familyId: derivRes.familyId,
        secondaryFamilyIds: derivRes.secondaryFamilyIds,
        confidence: derivRes.confidence,
        segments: derivRes.segments,
        formula,
        bridge,
        method: derivRes.method,
        confusables: [],
      };
    }

    const partialRes = tryPartialAffix(canon, posTags, e.definition);
    if (partialRes) {
      const [formula, bridge] = buildFormulaAndBridge(e.definition, partialRes.segments, partialRes.subType);
      return {
        id,
        row: e.row,
        word: e.word,
        canonical: canon,
        ipa,
        definition: e.definition,
        isDuplicate: Boolean(e.isDuplicate),
        track: 'standalone',
        subType: 'partial_affix',
        formationType: 'partial_affix',
        familyId: null,
        confidence: partialRes.confidence,
        segments: partialRes.segments,
        formula,
        bridge,
        method: partialRes.method,
        confusables: [],
      };
    }

    return {
      id,
      row: e.row,
      word: e.word,
      canonical: canon,
      ipa,
      definition: e.definition,
      isDuplicate: Boolean(e.isDuplicate),
      track: 'standalone',
      subType: 'standalone',
      formationType: 'pure_standalone',
      familyId: null,
      confidence: 0,
      segments: [],
      formula: '',
      bridge: '',
      method: 'none',
      confusables: [],
    };
  });

  // Pass 2a: Parent family inheritance
  const canonToRoot = new Map<string, string>();
  for (const item of analyzed) {
    if (item.familyId?.startsWith('root:')) canonToRoot.set(item.canonical, item.familyId);
  }
  for (const item of analyzed) {
    if (item.familyId?.startsWith('base:')) {
      const bw = item.familyId.slice(5);
      const rootFam = canonToRoot.get(bw);
      if (rootFam) {
        item.familyId = rootFam;
        item.subType = 'root_family';
      }
    }
  }

  // Pass 2b: Re-promote base head words (whether standalone or partial_affix)
  const activeBase = new Set<string>();
  for (const item of analyzed) {
    if (item.track === 'derivative' && item.familyId?.startsWith('base:')) activeBase.add(item.familyId);
  }
  for (const item of analyzed) {
    const bid = `base:${item.canonical}`;
    if (item.track === 'standalone' && activeBase.has(bid)) {
      const coreG = extractCoreGloss(item.definition, 14, true);
      item.track = 'derivative';
      item.subType = 'base_chain';
      item.formationType = 'affix_word';
      item.familyId = bid;
      item.confidence = 0.95;
      item.segments = [{ text: item.canonical, type: 'base', morphemeId: bid, gloss: coreG }];
      item.formula = `${item.canonical}(${shortGlossForFormula(coreG)})`;
      item.bridge = '本词族核心词基，由此派生出同族其他词条';
      item.method = 'base_head';
    }
  }

  // Pass 2c: Multi-root primary family optimization (join whichever root has larger family in this book)
  const rootFamCounts = new Map<string, number>();
  for (const item of analyzed) {
    if (item.track === 'derivative' && item.familyId?.startsWith('root:')) {
      rootFamCounts.set(item.familyId, (rootFamCounts.get(item.familyId) || 0) + 1);
    }
  }
  for (const item of analyzed) {
    if (item.formationType === 'multi_root' && item.familyId && item.secondaryFamilyIds?.length) {
      const primaryId = item.familyId;
      const altId = item.secondaryFamilyIds[0];
      const primaryCount = (rootFamCounts.get(primaryId) || 0) - 1;
      const altCount = rootFamCounts.get(altId) || 0;
      if (altCount > primaryCount) {
        item.familyId = altId;
        item.secondaryFamilyIds = [primaryId];
        rootFamCounts.set(primaryId, primaryCount);
        rootFamCounts.set(altId, altCount + 1);
      }
    }
  }

  // Pass 3: Single-member family classification (preserves formationType!)
  const famMap = new Map<string, WordEntry[]>();
  for (const item of analyzed) {
    if (item.track === 'derivative' && item.familyId) {
      const arr = famMap.get(item.familyId) || [];
      arr.push(item);
      famMap.set(item.familyId, arr);
    }
  }
  for (const members of famMap.values()) {
    if (members.length === 1) {
      const m = members[0];
      if (m.subType === 'root_family' || m.subType === 'base_chain') {
        if (m.segments.length <= 1) {
          m.track = 'standalone';
          m.subType = 'standalone';
          m.formationType = 'pure_standalone';
          m.familyId = null;
          m.segments = [];
          m.formula = '';
          m.bridge = '';
        } else {
          m.subType = 'single_root';
        }
      }
    }
  }

  // Pass 4: Build Word Families (deterministic family subType)
  const famFinal = new Map<string, WordEntry[]>();
  for (const item of analyzed) {
    if (item.track === 'derivative' && item.familyId) {
      const arr = famFinal.get(item.familyId) || [];
      arr.push(item);
      famFinal.set(item.familyId, arr);
    }
  }
  const COMP_META: Record<string, [string, string]> = {
    'comp:over': ['over- 合成词族', '过度 / 越过 / 翻转 / 上方'],
    'comp:under': ['under- 合成词族', '在下方 / 不足 / 暗中'],
    'comp:fore': ['fore- 合成词族', '在前 / 预先'],
    'comp:out': ['out- 合成词族', '向外 / 超出 / 显著'],
    'comp:up': ['up- 合成词族', '向上 / 托举 / 更新'],
    'comp:down': ['down- 合成词族', '向下 / 走低'],
    'comp:with': ['with- 合成词族', '向后撤 / 顶住对抗'],
    'comp:dual': ['双实词透明合成组', '由两个独立常见实词直接组合'],
  };

  const families: WordFamily[] = [];
  for (const [fid, members] of famFinal.entries()) {
    let subType: WordSubType;
    if (fid.startsWith('comp:')) {
      subType = 'compound';
    } else if (members.length === 1) {
      subType = 'single_root';
    } else if (fid.startsWith('root:')) {
      subType = 'root_family';
    } else {
      subType = 'base_chain';
    }
    let title = fid;
    let meaning = '';
    let mnemonic = '';
    let origin = '';
    let morphemeId: string | null = null;
    if (fid.startsWith('root:')) {
      const r = ROOT_BY_ID.get(fid);
      title = r?.display || fid;
      meaning = r?.meaning || '';
      mnemonic = r?.mnemonic || '';
      origin = r?.origin || '';
      morphemeId = fid;
    } else if (fid.startsWith('base:')) {
      const bw = fid.slice(5);
      title = bw;
      meaning = BASE_LEXICON[bw] || bookWords.get(bw) || '';
      mnemonic = `以独立词基 ${bw}（${meaning}）为中心加前后缀派生记忆`;
      origin = '词缀 + 单词派生';
    } else if (COMP_META[fid]) {
      [title, meaning] = COMP_META[fid];
      mnemonic = '透明复合构词：直接将左右两部分的直观含义拼合联想';
      origin = '英语复合词';
    } else {
      const key = fid.split(':')[1] || '';
      const p = PREFIXES.find((x) => x.variants[0]?.form.replace(/-$/, '') === key);
      title = `${key}- 合成组`;
      meaning = p?.meaning || '合成词联想组';
      mnemonic = p?.mnemonic || '';
      origin = '英语复合词';
      morphemeId = p?.id || null;
    }
    families.push({
      id: fid,
      title,
      meaning,
      mnemonic,
      origin,
      subType,
      morphemeId,
      wordIds: members.map((m) => m.id),
      count: members.length,
    });
  }
  families.sort((a, b) => b.count - a.count || a.title.localeCompare(b.title));

  // Pass 5: Morpheme Vault index (full derivatives + partial affix hints tracked separately)
  const morphWords = new Map<string, string[]>();
  const morphPartialWords = new Map<string, string[]>();
  for (const item of analyzed) {
    if (item.track === 'derivative') {
      const seen = new Set<string>();
      for (const seg of item.segments) {
        if (seg.morphemeId && !seg.morphemeId.startsWith('base:') && !seen.has(seg.morphemeId)) {
          seen.add(seg.morphemeId);
          const arr = morphWords.get(seg.morphemeId) || [];
          arr.push(item.id);
          morphWords.set(seg.morphemeId, arr);
        }
      }
    } else if (item.subType === 'partial_affix') {
      const seen = new Set<string>();
      for (const seg of item.segments) {
        if ((seg.type === 'prefix' || seg.type === 'suffix') && seg.morphemeId && !seen.has(seg.morphemeId)) {
          seen.add(seg.morphemeId);
          const arr = morphPartialWords.get(seg.morphemeId) || [];
          arr.push(item.id);
          morphPartialWords.set(seg.morphemeId, arr);
        }
      }
    }
  }
  const morphemes: MorphemeItem[] = [
    ...PREFIXES.map((p): MorphemeItem => {
      const wids = morphWords.get(p.id) || [];
      const pids = morphPartialWords.get(p.id) || [];
      return {
        id: p.id, type: 'prefix', display: p.display, variants: p.variants.map((v) => v.form),
        meaning: p.meaning, bridge: p.bridge, category: p.category, origin: p.origin,
        mnemonic: p.mnemonic, posEffect: null, wordIds: wids, partialWordIds: pids, count: wids.length + pids.length,
      };
    }),
    ...ROOTS.map((r): MorphemeItem => {
      const wids = morphWords.get(r.id) || [];
      return {
        id: r.id, type: 'root', display: r.display, variants: r.variants,
        meaning: r.meaning, bridge: r.meaning, category: r.category, origin: r.origin,
        mnemonic: r.mnemonic, posEffect: null, wordIds: wids, partialWordIds: [], count: wids.length,
      };
    }),
    ...SUFFIXES.map((s): MorphemeItem => {
      const wids = morphWords.get(s.id) || [];
      const pids = morphPartialWords.get(s.id) || [];
      return {
        id: s.id, type: 'suffix', display: s.display, variants: s.variants,
        meaning: s.meaning, bridge: s.bridge, category: s.category, origin: 'Derivational suffix',
        mnemonic: s.mnemonic, posEffect: s.posEffect, wordIds: wids, partialWordIds: pids, count: wids.length + pids.length,
      };
    }),
  ];

  // Pass 6: Confusable Lookalike Detection
  const byLen = new Map<number, WordEntry[]>();
  for (const item of analyzed) {
    if (item.canonical.length >= 3 && !item.canonical.includes('-')) {
      const arr = byLen.get(item.canonical.length) || [];
      arr.push(item);
      byLen.set(item.canonical.length, arr);
    }
  }
  const confusablePairs: ConfusablePair[] = [];
  const seenPairs = new Set<string>();
  for (const item of analyzed) {
    const a = item.canonical;
    const la = a.length;
    if (la < 3 || a.includes('-')) continue;
    const maxDist = la <= 5 ? 1 : 2;
    const cands = [...(byLen.get(la - 1) || []), ...(byLen.get(la) || []), ...(byLen.get(la + 1) || [])];
    const matches: [number, WordEntry][] = [];
    for (const other of cands) {
      if (other.id === item.id || a === other.canonical) continue;
      const b = other.canonical;
      if (a[0] !== b[0] && a.slice(-2) !== b.slice(-2)) continue;
      if (item.familyId && item.familyId === other.familyId) continue;
      const d = levenshtein(a, b);
      if (d <= maxDist && (d === 1 || (la >= 6 && a.slice(0, 3) === b.slice(0, 3)))) {
        matches.push([d, other]);
      }
    }
    matches.sort((x, y) => x[0] - y[0]);
    for (const [d, other] of matches.slice(0, 3)) {
      item.confusables.push(other.id);
      const pair = [item.id, other.id].sort() as [string, string];
      const key = `${pair[0]}|${pair[1]}`;
      if (item.track === 'standalone' && other.track === 'standalone' && !seenPairs.has(key)) {
        seenPairs.add(key);
        confusablePairs.push({ wordIds: pair, distance: d });
      }
    }
  }

  return {
    meta: {
      bookId: `book_${Date.now()}`,
      bookName: input.bookName,
      engineVersion: '3.0.0-pure-code',
      skippedHeader: input.skippedHeader,
      duplicates: input.duplicates,
      importedAt: new Date().toISOString(),
    },
    stats: {
      total: analyzed.length,
      derivativeTotal: analyzed.filter((x) => x.track === 'derivative').length,
      standaloneTotal: analyzed.filter((x) => x.track === 'standalone').length,
      rootFamilyWords: analyzed.filter((x) => x.subType === 'root_family').length,
      multiRootWords: analyzed.filter((x) => x.formationType === 'multi_root').length,
      baseChainWords: analyzed.filter((x) => x.subType === 'base_chain').length,
      compoundWords: analyzed.filter((x) => x.subType === 'compound').length,
      singleRootWords: analyzed.filter((x) => x.subType === 'single_root').length,
      partialAffixWords: analyzed.filter((x) => x.subType === 'partial_affix').length,
      pureStandaloneWords: analyzed.filter((x) => x.subType === 'standalone').length,
      familyCount: families.filter((f) => f.count >= 2).length,
      activePrefixes: morphemes.filter((m) => m.type === 'prefix' && m.count > 0).length,
      activeRoots: morphemes.filter((m) => m.type === 'root' && m.count > 0).length,
      activeSuffixes: morphemes.filter((m) => m.type === 'suffix' && m.count > 0).length,
      standaloneConfusablePairs: confusablePairs.length,
      duplicates: input.duplicates.length,
    },
    morphemes,
    families,
    words: analyzed,
    standaloneConfusablePairs: confusablePairs,
  };
}
