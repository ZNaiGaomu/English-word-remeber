import phonemesData from '@kb/phonemes.json';
import ipaDictData from '@kb/ipa_dict.json';
import type { PhonemeItem } from './types';

export const PHONEMES: PhonemeItem[] = phonemesData as PhonemeItem[];
export const IPA_DICT: Record<string, string> = ipaDictData as Record<string, string>;

export const PHONEME_BY_ID = new Map<string, PhonemeItem>(PHONEMES.map((p) => [p.id, p]));
export const PHONEME_BY_SYMBOL = new Map<string, PhonemeItem>(PHONEMES.map((p) => [p.symbol, p]));

// Longest-first symbols so diphthongs (eɪ, aɪ, tʃ, dʒ, iː, ...) match before single letters
const SORTED_SYMBOLS = [...PHONEMES].map((p) => p.symbol).sort((a, b) => b.length - a.length);

export interface IpaToken {
  text: string;
  kind: 'stress' | 'vowel' | 'consonant' | 'space';
  phoneme?: PhonemeItem;
}

export function tokenizeIpa(ipa: string): IpaToken[] {
  const clean = (ipa || '').replace(/^\/+|\/+$/g, '').trim();
  const tokens: IpaToken[] = [];
  let i = 0;
  while (i < clean.length) {
    const ch = clean[i];
    if (ch === 'ˈ' || ch === 'ˌ') {
      tokens.push({ text: ch, kind: 'stress' });
      i += 1;
      continue;
    }
    if (ch === ' ' || ch === '·') {
      tokens.push({ text: ch, kind: 'space' });
      i += 1;
      continue;
    }
    let matched = false;
    for (const sym of SORTED_SYMBOLS) {
      if (clean.startsWith(sym, i)) {
        const p = PHONEME_BY_SYMBOL.get(sym)!;
        tokens.push({ text: sym, kind: p.kind, phoneme: p });
        i += sym.length;
        matched = true;
        break;
      }
    }
    if (!matched) {
      i += 1;
    }
  }
  return tokens;
}

/**
 * Deterministic pure-code English Grapheme-to-Phoneme (G2P) fallback for out-of-dictionary words.
 * Strictly emits symbols from the 44-phoneme KB. Mirrors engine-py/analyzer.py 100%.
 */
export function fallbackWordToIpa(word: string): string {
  const w = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!w) return '';

  const rules: [string, string][] = [
    ['tion', 'ʃən'],
    ['sion', 'ʒən'],
    ['cious', 'ʃəs'],
    ['tious', 'ʃəs'],
    ['ough', 'ɔː'],
    ['igh', 'aɪ'],
    ['tch', 'tʃ'],
    ['dge', 'dʒ'],
    ['ear', 'ɪər'],
    ['air', 'eər'],
    ['eer', 'ɪər'],
    ['ure', 'jʊər'],
    ['ch', 'tʃ'],
    ['sh', 'ʃ'],
    ['th', 'θ'],
    ['ph', 'f'],
    ['wh', 'w'],
    ['ng', 'ŋ'],
    ['ck', 'k'],
    ['qu', 'kw'],
    ['kn', 'n'],
    ['wr', 'r'],
    ['ee', 'iː'],
    ['ea', 'iː'],
    ['oo', 'uː'],
    ['ai', 'eɪ'],
    ['ay', 'eɪ'],
    ['oi', 'ɔɪ'],
    ['oy', 'ɔɪ'],
    ['ou', 'aʊ'],
    ['ow', 'əʊ'],
    ['au', 'ɔː'],
    ['aw', 'ɔː'],
    ['ie', 'iː'],
    ['ei', 'eɪ'],
    ['ar', 'ɑːr'],
    ['or', 'ɔːr'],
    ['er', 'ər'],
    ['ir', 'ɜːr'],
    ['ur', 'ɜːr'],
  ];

  let out = '';
  let i = 0;
  const len = w.length;
  while (i < len) {
    // Silent final 'e' (when preceded by consonant and word len > 2)
    if (i === len - 1 && w[i] === 'e' && len > 2 && !'aeiou'.includes(w[i - 1])) {
      i += 1;
      continue;
    }
    let hit = false;
    for (const [pat, rep] of rules) {
      if (w.startsWith(pat, i)) {
        out += rep;
        i += pat.length;
        hit = true;
        break;
      }
    }
    if (hit) continue;

    // Skip doubled identical consonants
    if (i + 1 < len && w[i] === w[i + 1] && !'aeiou'.includes(w[i])) {
      i += 1;
      continue;
    }

    const ch = w[i];
    const next = w[i + 1] || '';
    const isMagicE = i + 2 === len - 1 && w[len - 1] === 'e' && !'aeiou'.includes(next);
    if (ch === 'c') out += 'eiy'.includes(next) ? 's' : 'k';
    else if (ch === 'g') out += 'eiy'.includes(next) ? 'dʒ' : 'ɡ';
    else if (ch === 'x') out += 'ks';
    else if (ch === 'y') out += i === 0 ? 'j' : i === len - 1 ? 'iː' : 'ɪ';
    else if (ch === 'a') out += isMagicE ? 'eɪ' : 'æ';
    else if (ch === 'e') out += isMagicE ? 'iː' : 'e';
    else if (ch === 'i') out += isMagicE ? 'aɪ' : 'ɪ';
    else if (ch === 'o') out += isMagicE ? 'əʊ' : 'ɒ';
    else if (ch === 'u') out += isMagicE ? 'juː' : 'ʌ';
    else if ('pbtdkfvszhmnlrw'.includes(ch)) out += ch;
    else if (ch === 'j') out += 'dʒ';
    else if (ch === 'q') out += 'k';
    i += 1;
  }
  return out;
}

export function resolveWordIpa(canonical: string): string {
  const w = (canonical || '').trim().toLowerCase();
  if (!w) return '';
  if (IPA_DICT[w]) return IPA_DICT[w];

  if (w.includes(' ')) {
    return w
      .split(/\s+/)
      .filter(Boolean)
      .map((part) => resolveWordIpa(part))
      .join(' ');
  }
  if (w.includes('-')) {
    return w
      .split('-')
      .filter(Boolean)
      .map((part) => resolveWordIpa(part))
      .join('');
  }

  // Common regular inflections/spellings backed by IPA_DICT
  if (w.endsWith('ise') && IPA_DICT[w.slice(0, -3) + 'ize']) return IPA_DICT[w.slice(0, -3) + 'ize'];
  if (w.includes('our') && IPA_DICT[w.replace('our', 'or')]) return IPA_DICT[w.replace('our', 'or')];
  if (w.endsWith('s') && w.length > 3 && IPA_DICT[w.slice(0, -1)]) {
    const base = IPA_DICT[w.slice(0, -1)];
    const tail = base.slice(-1);
    return base + ('ptkfθ'.includes(tail) ? 's' : 'szʃʒ'.includes(tail) ? 'ɪz' : 'z');
  }
  if (w.endsWith('ed') && w.length > 4) {
    const stem = IPA_DICT[w.slice(0, -2)] || IPA_DICT[w.slice(0, -1)];
    if (stem) {
      const tail = stem.slice(-1);
      return stem + (tail === 't' || tail === 'd' ? 'ɪd' : 'pkfθsʃ'.includes(tail) ? 't' : 'd');
    }
  }
  if (w.endsWith('ing') && w.length > 5) {
    const stem = IPA_DICT[w.slice(0, -3)] || IPA_DICT[w.slice(0, -3) + 'e'];
    if (stem) return stem + 'ɪŋ';
  }
  if (w.endsWith('ly') && w.length > 4 && IPA_DICT[w.slice(0, -2)]) {
    return IPA_DICT[w.slice(0, -2)] + 'liː';
  }
  if (w.endsWith('ness') && w.length > 6 && IPA_DICT[w.slice(0, -4)]) {
    return IPA_DICT[w.slice(0, -4)] + 'nəs';
  }
  if (w.endsWith('ment') && w.length > 6 && IPA_DICT[w.slice(0, -4)]) {
    return IPA_DICT[w.slice(0, -4)] + 'mənt';
  }

  return fallbackWordToIpa(w);
}

export interface MinimalPairContrast {
  id: string;
  phonemeAId: string;
  phonemeBId: string;
  title: string;
  tip: string;
  pairs: { a: string; aIpa: string; aGloss: string; b: string; bIpa: string; bGloss: string }[];
}

export const MINIMAL_PAIRS: MinimalPairContrast[] = [
  {
    id: 'mp:i',
    phonemeAId: 'ipa:i_long',
    phonemeBId: 'ipa:i_short',
    title: '/iː/ vs /ɪ/ · 微笑长音 vs 放松短音',
    tip: '/iː/ 嘴角用力向两边拉紧拉长；/ɪ/ 嘴肌完全放松，短促带一点「欸」感。',
    pairs: [
      { a: 'sheep', aIpa: '/ʃiːp/', aGloss: '绵羊', b: 'ship', bIpa: '/ʃɪp/', bGloss: '船' },
      { a: 'leave', aIpa: '/liːv/', aGloss: '离开', b: 'live', bIpa: '/lɪv/', bGloss: '居住' },
      { a: 'reach', aIpa: '/riːtʃ/', aGloss: '到达', b: 'rich', bIpa: '/rɪtʃ/', bGloss: '富有的' },
    ],
  },
  {
    id: 'mp:ae_e',
    phonemeAId: 'ipa:ae',
    phonemeBId: 'ipa:e',
    title: '/æ/ vs /e/ · 梅花大口 vs 小口短音',
    tip: '/æ/ 嘴张大到两指宽且压扁；/e/ 仅张一指宽，切勿混成同一个「爱」。',
    pairs: [
      { a: 'bad', aIpa: '/bæd/', aGloss: '坏的', b: 'bed', bIpa: '/bed/', bGloss: '床' },
      { a: 'man', aIpa: '/mæn/', aGloss: '男人', b: 'men', bIpa: '/men/', bGloss: '男人们' },
      { a: 'pan', aIpa: '/pæn/', aGloss: '平底锅', b: 'pen', bIpa: '/pen/', bGloss: '钢笔' },
    ],
  },
  {
    id: 'mp:th_s',
    phonemeAId: 'ipa:th_vless',
    phonemeBId: 'ipa:s',
    title: '/θ/ vs /s/ · 咬舌清音 vs 齿龈嘶音',
    tip: '发 /θ/ 时舌尖一定要轻抵上下齿之间吹气；/s/ 舌尖缩在牙后。',
    pairs: [
      { a: 'think', aIpa: '/θɪŋk/', aGloss: '思考', b: 'sink', bIpa: '/sɪŋk/', bGloss: '下沉' },
      { a: 'thank', aIpa: '/θæŋk/', aGloss: '感谢', b: 'sank', bIpa: '/sæŋk/', bGloss: '沉没' },
      { a: 'path', aIpa: '/pɑːθ/', aGloss: '小路', b: 'pass', bIpa: '/pɑːs/', bGloss: '通过' },
    ],
  },
  {
    id: 'mp:dh_z',
    phonemeAId: 'ipa:th_voiced',
    phonemeBId: 'ipa:z',
    title: '/ð/ vs /z/ · 咬舌浊音 vs 蜂鸣浊音',
    tip: '/ð/ 轻咬舌尖同时声带振动；/z/ 舌尖不伸出齿外。',
    pairs: [
      { a: 'they', aIpa: '/ðeɪ/', aGloss: '他们', b: 'zone', bIpa: '/zəʊn/', bGloss: '区域' },
      { a: 'breathe', aIpa: '/briːð/', aGloss: '呼吸', b: 'breeze', bIpa: '/briːz/', bGloss: '微风' },
      { a: 'clothe', aIpa: '/kləʊð/', aGloss: '给…穿衣', b: 'close', bIpa: '/kləʊz/', bGloss: '关闭' },
    ],
  },
  {
    id: 'mp:v_w',
    phonemeAId: 'ipa:v',
    phonemeBId: 'ipa:w',
    title: '/v/ vs /w/ · 上齿咬下唇 vs 双唇噘圆',
    tip: '中国人最常混！/v/ 上牙必须轻咬下唇振动；/w/ 双唇收圆不碰牙齿。',
    pairs: [
      { a: 'vest', aIpa: '/vest/', aGloss: '背心', b: 'west', bIpa: '/west/', bGloss: '西方' },
      { a: 'vine', aIpa: '/vaɪn/', aGloss: '藤蔓', b: 'wine', bIpa: '/waɪn/', bGloss: '葡萄酒' },
      { a: 'very', aIpa: '/ˈveriː/', aGloss: '非常', b: 'wary', bIpa: '/ˈweəriː/', bGloss: '谨慎的' },
    ],
  },
  {
    id: 'mp:l_r',
    phonemeAId: 'ipa:l',
    phonemeBId: 'ipa:r',
    title: '/l/ vs /r/ · 舌尖顶齿龈 vs 舌尖悬空卷起',
    tip: '/l/ 舌尖稳稳顶住上齿龈；/r/ 双唇略圆、舌尖悬空微卷绝不碰上颚。',
    pairs: [
      { a: 'light', aIpa: '/laɪt/', aGloss: '光线', b: 'right', bIpa: '/raɪt/', bGloss: '正确的' },
      { a: 'lead', aIpa: '/liːd/', aGloss: '引领', b: 'read', bIpa: '/riːd/', bGloss: '阅读' },
      { a: 'collect', aIpa: '/kəˈlekt/', aGloss: '收集', b: 'correct', bIpa: '/kəˈrekt/', bGloss: '纠正' },
    ],
  },
  {
    id: 'mp:n_ng',
    phonemeAId: 'ipa:n',
    phonemeBId: 'ipa:ng',
    title: '/n/ vs /ŋ/ · 前鼻音 vs 后鼻音',
    tip: '/n/ 舌尖抬起顶上齿龈；/ŋ/ 舌尖放平、舌根顶住软腭鼻腔共鸣。',
    pairs: [
      { a: 'thin', aIpa: '/θɪn/', aGloss: '薄的', b: 'thing', bIpa: '/θɪŋ/', bGloss: '事物' },
      { a: 'sin', aIpa: '/sɪn/', aGloss: '罪过', b: 'sing', bIpa: '/sɪŋ/', bGloss: '唱歌' },
      { a: 'win', aIpa: '/wɪn/', aGloss: '获胜', b: 'wing', bIpa: '/wɪŋ/', bGloss: '翅膀' },
    ],
  },
  {
    id: 'mp:u',
    phonemeAId: 'ipa:u_long',
    phonemeBId: 'ipa:u_short',
    title: '/uː/ vs /ʊ/ · 噘唇长呜 vs 放松短乌',
    tip: '/uː/ 双唇收紧向前噘圆拉长；/ʊ/ 双唇放松自然、短促收尾。',
    pairs: [
      { a: 'fool', aIpa: '/fuːl/', aGloss: '愚人', b: 'full', bIpa: '/fʊl/', bGloss: '满的' },
      { a: 'pool', aIpa: '/puːl/', aGloss: '水池', b: 'pull', bIpa: '/pʊl/', bGloss: '拉' },
      { a: 'suit', aIpa: '/suːt/', aGloss: '适合/套装', b: 'soot', bIpa: '/sʊt/', bGloss: '煤烟' },
    ],
  },
  {
    id: 'mp:o_ou',
    phonemeAId: 'ipa:o_long',
    phonemeBId: 'ipa:ou',
    title: '/ɔː/ vs /əʊ/ · 固定圆唇 vs 滑动双元音',
    tip: '/ɔː/ 保持开口圆唇不动；/əʊ/ 口型要明显由松向圆滑动收小。',
    pairs: [
      { a: 'law', aIpa: '/lɔː/', aGloss: '法律', b: 'low', bIpa: '/ləʊ/', bGloss: '低的' },
      { a: 'call', aIpa: '/kɔːl/', aGloss: '呼叫', b: 'coal', bIpa: '/kəʊl/', bGloss: '煤炭' },
      { a: 'bought', aIpa: '/bɔːt/', aGloss: '买了', b: 'boat', bIpa: '/bəʊt/', bGloss: '小船' },
    ],
  },
  {
    id: 'mp:a_wedge',
    phonemeAId: 'ipa:a_long',
    phonemeBId: 'ipa:wedge',
    title: '/ɑː/ vs /ʌ/ · 深喉长啊 vs 短促轻呃',
    tip: '/ɑː/ 舌后压低拉长饱满；/ʌ/ 口型较小且短促有力。',
    pairs: [
      { a: 'calm', aIpa: '/kɑːm/', aGloss: '冷静的', b: 'come', bIpa: '/kʌm/', bGloss: '来' },
      { a: 'heart', aIpa: '/hɑːt/', aGloss: '心脏', b: 'hut', bIpa: '/hʌt/', bGloss: '小屋' },
      { a: 'march', aIpa: '/mɑːtʃ/', aGloss: '行进', b: 'much', bIpa: '/mʌtʃ/', bGloss: '许多' },
    ],
  },
  {
    id: 'mp:sh_s',
    phonemeAId: 'ipa:sh',
    phonemeBId: 'ipa:s',
    title: '/ʃ/ vs /s/ · 翘唇嘘音 vs 扁唇嘶音',
    tip: '/ʃ/ 嘴唇微圆向前翘起；/s/ 嘴角向两侧略展、舌尖靠前。',
    pairs: [
      { a: 'she', aIpa: '/ʃiː/', aGloss: '她', b: 'sea', bIpa: '/siː/', bGloss: '大海' },
      { a: 'short', aIpa: '/ʃɔːt/', aGloss: '短的', b: 'sort', bIpa: '/sɔːt/', bGloss: '种类' },
      { a: 'clash', aIpa: '/klæʃ/', aGloss: '冲突', b: 'class', bIpa: '/klɑːs/', bGloss: '班级' },
    ],
  },
  {
    id: 'mp:ch_j',
    phonemeAId: 'ipa:ch',
    phonemeBId: 'ipa:j',
    title: '/tʃ/ vs /dʒ/ · 清破擦 vs 浊破擦',
    tip: '口型完全一致，手摸喉结区分：/tʃ/ 无振动强送气；/dʒ/ 喉咙明显振动。',
    pairs: [
      { a: 'cheap', aIpa: '/tʃiːp/', aGloss: '便宜的', b: 'jeep', bIpa: '/dʒiːp/', bGloss: '吉普车' },
      { a: 'choke', aIpa: '/tʃəʊk/', aGloss: '窒息', b: 'joke', bIpa: '/dʒəʊk/', bGloss: '笑话' },
      { a: 'batch', aIpa: '/bætʃ/', aGloss: '一批', b: 'badge', bIpa: '/bædʒ/', bGloss: '徽章' },
    ],
  },
];
