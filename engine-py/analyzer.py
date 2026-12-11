"""
RootCraft Pure-Code Morphological Analyzer (Zero AI / 100% Deterministic).
Mirrors the exact TypeScript algorithm in web/src/engine/analyzer.ts using shared data/*.json.
"""
import json
import os
import re
from collections import defaultdict
from typing import Any, Dict, List, Optional, Tuple


DATA_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "data"))


def _load_json(name: str, data_dir: str = DATA_DIR) -> Any:
    with open(os.path.join(data_dir, name), "r", encoding="utf-8") as f:
        return json.load(f)


def canonicalize_word(raw: str) -> str:
    """Normalize variant spellings like authorize/-ise, labo(u)r, distil(l), dialog(ue)."""
    s = raw.strip()
    s = re.sub(r"/-ise\b", "", s, flags=re.I)
    s = re.sub(r"/-ize\b", "", s, flags=re.I)
    if "(l)" in s.lower():
        s = re.sub(r"\(l\)", "l", s, flags=re.I)
    elif "(ue)" in s.lower():
        s = re.sub(r"\(ue\)", "ue", s, flags=re.I)
    else:
        s = re.sub(r"\([^)]*\)", "", s)
    return s.strip().lower()


def extract_core_gloss(definition: str, max_len: int = 24, strip_parens: bool = False) -> str:
    """Extract concise core Chinese meaning from Column B definition."""
    if not definition:
        return ""
    cleaned = re.sub(
        r"\b(?:adj|adv|prep|conj|pron|abbr|aux|det|int|num|art|vt|vi|n|v|a)\.\s*",
        "",
        definition,
    )
    cleaned = cleaned.replace("&", "").strip()
    if strip_parens:
        cleaned = re.sub(r"（[^）]*）", "", cleaned)
        cleaned = re.sub(r"\([^)]*\)", "", cleaned)
        cleaned = cleaned.strip("；，, ")
    parts = [p.strip() for p in re.split(r"[；;]", cleaned) if p.strip()]
    out = ""
    for p in parts:
        candidate = (out + "；" + p) if out else p
        if len(candidate) <= max_len:
            out = candidate
        elif not out:
            out = p[:max_len]
            break
        else:
            break
    return out.strip("；，, ")


def short_gloss_for_formula(gloss: str, max_len: int = 8) -> str:
    """Produce a crisp, non-empty gloss tag inside formula segments like stock(现货)."""
    s = re.sub(r"（[^）]*）", "", gloss or "")
    s = re.sub(r"\([^)]*\)", "", s).strip()
    if not s:
        s = (gloss or "").replace("（", "").replace("）", "").strip()
    s = re.split(r"[，；;,/]", s)[0].strip()
    if len(s) > max_len:
        s = s[:max_len]
    return s


def detect_pos_tags(definition: str) -> List[str]:
    return re.findall(r"\b(adj|adv|prep|conj|pron|abbr|vt|vi|n|v|a)\.", definition or "")


def normalize_pos_tag(tag: str) -> str:
    if tag in ("vt", "vi", "v"):
        return "v"
    if tag in ("a", "adj"):
        return "adj"
    return tag


def levenshtein(a: str, b: str) -> int:
    if a == b:
        return 0
    la, lb = len(a), len(b)
    if abs(la - lb) > 2:
        return 3
    prev = list(range(lb + 1))
    for i, ca in enumerate(a, 1):
        curr = [i] + [0] * lb
        for j, cb in enumerate(b, 1):
            cost = 0 if ca == cb else 1
            curr[j] = min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost)
        prev = curr
    return prev[lb]


class MorphologicalAnalyzer:
    def __init__(self, data_dir: str = DATA_DIR):
        self.prefixes: List[Dict[str, Any]] = _load_json("prefixes.json", data_dir)
        self.roots: List[Dict[str, Any]] = _load_json("roots.json", data_dir)
        self.suffixes: List[Dict[str, Any]] = _load_json("suffixes.json", data_dir)
        self.base_lexicon: Dict[str, str] = _load_json("base_lexicon.json", data_dir)
        self.guardrails: Dict[str, Any] = _load_json("anti_false_positive.json", data_dir)
        ipa_path = os.path.join(data_dir, "ipa_dict.json")
        self.ipa_dict: Dict[str, str] = _load_json("ipa_dict.json", data_dir) if os.path.exists(ipa_path) else {}

        self.prefix_by_id = {p["id"]: p for p in self.prefixes}
        self.root_by_id = {r["id"]: r for r in self.roots}
        self.suffix_by_id = {s["id"]: s for s in self.suffixes}

        self.never_split = set(w.lower() for w in self.guardrails.get("never_split_words", []))
        self.root_exclusions = {
            rid: set(w.lower() for w in ws)
            for rid, ws in self.guardrails.get("root_exclusions", {}).items()
        }
        self.forbidden_compounds = set(
            w.lower() for w in self.guardrails.get("forbidden_compounds", [])
            if not w.endswith("_ok")
        )
        self.free_base_blacklist = set(w.lower() for w in self.guardrails.get("free_base_blacklist", []))
        v3_rules = self.guardrails.get("v3_rules", {})
        self.free_base_prefixes = set(v3_rules.get("free_base_prefixes", []))
        self.free_base_short_allow = set(w.lower() for w in v3_rules.get("free_base_short_allow", []))
        self.free_base_exclusions = set(w.lower() for w in v3_rules.get("free_base_exclusions", []))
        self.partial_affix_prefixes = set(v3_rules.get("partial_affix_prefixes", []))
        self.partial_affix_suffixes = set(v3_rules.get("partial_affix_suffixes", []))
        self.partial_affix_no_pos_suffixes = set(w.lower() for w in v3_rules.get("partial_affix_no_pos_suffixes", []))
        self.partial_affix_exclusions = set(w.lower() for w in v3_rules.get("partial_affix_exclusions", []))
        self.shared_e_roots = set(v3_rules.get("e_roots", []))
        self.shared_a_roots = set(v3_rules.get("a_roots", []))
        self.partial_standalone_prefixes = {
            "pre:un", "pre:non", "pre:dis", "pre:mis", "pre:pre", "pre:anti", "pre:auto",
            "pre:multi", "pre:mono", "pre:cata", "pre:hypo", "pre:hyper", "pre:inter",
            "pre:intra", "pre:super", "pre:trans", "pre:counter", "pre:mini", "pre:macro",
            "pre:pseudo", "pre:semi", "pre:hemi", "pre:ultra", "pre:extra", "pre:meta",
            "pre:omni", "pre:over", "pre:under", "pre:fore", "pre:sub", "pre:bi", "pre:tri",
            "pre:bene", "pre:mal", "pre:out", "pre:sur",
        }
        self.a_free_bases = {
            "rise", "wake", "sleep", "live", "side", "head", "broad", "float", "loud",
            "lone", "like", "cross", "round", "shore", "part", "way",
        }

        self.prefix_variants: List[Tuple[str, Optional[re.Pattern], Dict[str, Any]]] = []
        for p in self.prefixes:
            for v in p["variants"]:
                form = v["form"]
                pat = re.compile(f"^{v['before']}") if v.get("before") else None
                self.prefix_variants.append((form, pat, p))
        self.prefix_variants.sort(key=lambda x: len(x[0]), reverse=True)

        self.suffix_variants: List[Tuple[str, Dict[str, Any]]] = []
        for s in self.suffixes:
            for v in s["variants"]:
                self.suffix_variants.append((v, s))
        self.suffix_variants.sort(key=lambda x: len(x[0]), reverse=True)

        self.root_variants: List[Tuple[str, Dict[str, Any]]] = []
        for r in self.roots:
            for v in r["variants"]:
                self.root_variants.append((v, r))
        self.root_variants.sort(key=lambda x: len(x[0]), reverse=True)

        self.productive_compound_prefixes = [
            ("straight", "径直/坦率"),
            ("before", "在……之前"),
            ("common", "共同/普通"),
            ("counter", "反向/对应"),
            ("under", "在下方/不足/暗中"),
            ("forth", "向前"),
            ("whole", "整体/批量"),
            ("where", "在何处"),
            ("over", "过度/越过/上方"),
            ("fore", "在前/预先"),
            ("with", "向后/对抗"),
            ("down", "向下"),
            ("head", "首位/总部"),
            ("high", "高/重点"),
            ("land", "土地/陆地"),
            ("live", "活的/牲畜"),
            ("mile", "英里"),
            ("mini", "微型"),
            ("nick", "刻痕/外号"),
            ("pipe", "管道"),
            ("plat", "平坦"),
            ("safe", "安全"),
            ("self", "自我"),
            ("snap", "瞬间快拍"),
            ("spot", "点/聚光"),
            ("well", "良好/健康"),
            ("will", "意志"),
            ("non", "非/不"),
            ("out", "向外/超出"),
            ("sub", "次级/副"),
            ("off", "离开/衍生"),
            ("mis", "错误"),
            ("mid", "中间"),
            ("up", "向上"),
            ("by", "从旁/绕过"),
            ("in", "天生/向内"),
        ]

    # ---------- Orthography Restoration Helpers ----------
    def _restore_base_candidates(self, stem: str, suf_form: str) -> List[str]:
        cands = [stem]
        if not stem:
            return cands
        cands.append(stem + "e")
        if stem.endswith("i"):
            cands.append(stem[:-1] + "y")
        if len(stem) >= 3 and stem[-1] == stem[-2] and stem[-1] not in "lsz":
            cands.append(stem[:-1])
        if suf_form in ("ation", "ative", "ator", "able", "atory") and len(stem) >= 3:
            cands.append(stem + "ate")
        if suf_form in ("ion", "ive", "or") and stem.endswith("t"):
            cands.append(stem + "e")
        if suf_form in ("sion", "sive") and stem.endswith("s"):
            cands.append(stem[:-1] + "d")
            cands.append(stem[:-1] + "de")
            cands.append(stem[:-1] + "t")
        if suf_form in ("cy", "ce", "ance", "ence", "ancy", "ency"):
            if suf_form == "cy":
                cands.append(stem + "t")
                cands.append(stem + "te")
            elif suf_form in ("ance", "ancy"):
                cands.append(stem + "ant")
                if len(stem) >= 3:
                    cands.append(stem + "ate")
            elif suf_form in ("ence", "ency"):
                cands.append(stem + "ent")
        if stem.endswith("iz") or stem.endswith("is"):
            cands.append(stem + "e")
        if suf_form in ("ability", "ibility"):
            cands.append(stem + ("able" if suf_form.startswith("a") else "ible"))
        if suf_form in ("ization", "isation"):
            cands.append(stem)
            cands.append(stem + "e")
        if suf_form == "ification":
            cands.append(stem + "y")
            cands.append(stem + "ify")
        if stem.endswith("ific"):
            cands.append(stem[:-2] + "y")
        if stem.endswith("if"):
            cands.append(stem + "y")
        seen = set()
        out = []
        for c in cands:
            if c and c not in seen:
                seen.add(c)
                out.append(c)
        return out

    # ---------- Prefix / Suffix Peeling ----------
    def _peel_prefixes(self, word: str, pos_tags: List[str], depth: int = 0) -> List[Tuple[List[Dict[str, Any]], str]]:
        results: List[Tuple[List[Dict[str, Any]], str]] = [([], word)]
        if depth >= 2 or len(word) < 4:
            return results

        is_neg_pos = any(t in ("adj", "adv", "a") for t in pos_tags) and not any(t in ("v", "vt", "vi") for t in pos_tags)

        # Special Latin o- before mit (omit = ob/o + mit)
        if depth == 0 and word.startswith("omit"):
            p_ob = self.prefix_by_id["pre:ob"]
            results.append(([{"text": "o", "type": "prefix", "morphemeId": "pre:ob", "gloss": "离开/迎面"}], word[1:]))
        if depth == 0 and word == "ascertain":
            p_ad = self.prefix_by_id.get("pre:ad")
            if p_ad:
                results.append(([{"text": "as", "type": "prefix", "morphemeId": "pre:ad", "gloss": p_ad["meaning"]}], word[2:]))

        for form, before_pat, p_obj in self.prefix_variants:
            if not word.startswith(form):
                continue
            rem = word[len(form):]
            if len(rem) < 3:
                continue
            if before_pat and not before_pat.match(rem):
                continue

            # Disambiguate pre:in_dir vs pre:in_neg
            NEG_STEMS = (
                "equal", "convenien", "stabil", "capacit", "accurac", "abilit", "justic",
                "sensit", "security", "complet", "depend", "valid", "organic", "formal",
                "direct", "visible", "rational", "regular", "moral", "mortal", "practical",
                "tangible", "definite", "adequate", "different", "dispens", "tolerant",
                "audible", "credible", "compatible", "capable", "accessible", "eligible",
                "edible", "flexible", "humane", "mature", "moderate", "partial", "personal",
                "possible", "probable", "proper", "pure", "relevant", "reversible",
                "significant", "soluble", "sufficient", "vulnerable", "active", "accurate",
            )
            DIR_IN_ADJ_STEMS = (
                "debt", "flam", "clin", "form", "spir", "volv", "jur", "herent", "herit",
                "fect", "fluen", "tense", "tent", "tact", "terior", "ternal", "timate",
                "trinsic", "tricate", "coming", "bound", "born", "door", "land", "side",
                "sight", "stant", "stinct",
            )
            is_dir_in_stem = any(rem.startswith(k) for k in DIR_IN_ADJ_STEMS)
            if p_obj["id"] == "pre:in_neg":
                if is_dir_in_stem:
                    continue
                if not is_neg_pos and not any(rem.startswith(k) for k in NEG_STEMS):
                    continue
            if p_obj["id"] == "pre:in_dir" and is_neg_pos and not is_dir_in_stem:
                if any(rem.startswith(k) for k in NEG_STEMS):
                    continue
            if len(form) == 1 and depth > 0:
                continue

            seg = {
                "text": form,
                "type": "prefix",
                "morphemeId": p_obj["id"],
                "gloss": p_obj["meaning"],
            }
            results.append(([seg], rem))

            # General Latin S-elision phonology rule:
            # ex + spect -> expect, ex + spir -> expire, ex + sist -> exist,
            # sus + spect -> suspect, trans + scend -> transcend
            if form in ("ex", "sus", "tran", "trans", "di", "dis") and not rem.startswith("s"):
                if rem[:1] in ("p", "t", "c", "i"):
                    results.append(([seg], "s" + rem))
            if form == "trans" and word.startswith("transcend"):
                pass

            if depth == 0 and len(rem) >= 5 and form in (
                "un", "in", "im", "ir", "il", "re", "de", "dis", "pre", "co", "sub",
                "over", "under", "non", "mis", "inter", "super", "trans", "ex", "ad",
                "ac", "ap", "af", "al", "ar", "as", "at", "cor",
            ):
                for sub_segs, sub_rem in self._peel_prefixes(rem, pos_tags, depth=1):
                    if sub_segs and sub_segs[0]["morphemeId"] != p_obj["id"]:
                        results.append(([seg] + sub_segs, sub_rem))

        # Special Latin tran- before scend (transcend = trans + scend with s-coalescence)
        if depth == 0 and word.startswith("transc") and len(word) >= 8:
            p_tr = self.prefix_by_id["pre:trans"]
            seg = {"text": "tran(s)", "type": "prefix", "morphemeId": "pre:trans", "gloss": p_tr["meaning"]}
            results.append(([seg], word[4:]))

        return results

    def _is_suffix_pos_compatible(
        self,
        s_obj: Dict[str, Any],
        suf_form: str,
        pos_tags: List[str],
        definition: str,
        strict_no_pos: bool,
    ) -> bool:
        allowed = s_obj.get("allowedPos")
        if not allowed:
            return True
        if pos_tags:
            return any(normalize_pos_tag(t) in allowed for t in pos_tags)
        if not strict_no_pos:
            return True
        if suf_form in self.partial_affix_no_pos_suffixes:
            return True
        def_clean = (definition or "").strip()
        if "adj" in allowed and re.search(r"的[；;，,\s）)]*$", def_clean):
            return True
        if "adv" in allowed and re.search(r"地[；;，,\s）)]*$", def_clean):
            return True
        return False

    def _peel_suffixes(
        self,
        stem: str,
        pos_tags: List[str],
        depth: int = 0,
        allow_bound_only: bool = False,
    ) -> List[Tuple[str, List[Dict[str, Any]]]]:
        results: List[Tuple[str, List[Dict[str, Any]]]] = [(stem, [])]
        if depth >= 2 or len(stem) < 4:
            return results

        is_only_noun = ("n" in pos_tags) and not any(t in ("adj", "a") for t in pos_tags)
        is_adj_pos = any(t in ("adj", "a") for t in pos_tags)
        is_only_adj = is_adj_pos and ("n" not in pos_tags)
        is_adj_primary = is_only_adj or (is_adj_pos and len(pos_tags) > 0 and pos_tags[0] in ("adj", "a"))

        for form, s_obj in self.suffix_variants:
            if s_obj.get("boundRootOnly") and not allow_bound_only:
                continue
            if not stem.endswith(form):
                continue
            # Disambiguate suf:al (adj) vs suf:al_n (noun)
            if s_obj["id"] == "suf:al_n" and not is_only_noun:
                continue
            if s_obj["id"] == "suf:al" and form == "al" and is_only_noun:
                continue
            # Disambiguate suf:ary_adj (adj) vs suf:ry (noun)
            if s_obj["id"] == "suf:ary_adj" and not is_adj_primary:
                continue
            if s_obj["id"] == "suf:ry" and form in ("ary", "ory", "atory", "itory") and is_adj_primary:
                continue
            rem = stem[:-len(form)]
            if len(rem) < 2:
                continue
            if len(form) == 1 and len(rem) < 4:
                continue
            seg = {
                "text": form,
                "type": "suffix",
                "morphemeId": s_obj["id"],
                "gloss": s_obj.get("shortGloss", s_obj["posEffect"]),
            }
            results.append((rem, [seg]))
            if depth == 0 and len(rem) >= 5:
                for sub_core, sub_segs in self._peel_suffixes(rem, pos_tags, depth=1, allow_bound_only=allow_bound_only):
                    if sub_segs and sub_segs[0]["morphemeId"] != s_obj["id"]:
                        results.append((sub_core, sub_segs + [seg]))
        return results

    # ---------- Stage 1a: Hyphen & Productive Prefix Compounds ----------
    def _try_prefix_compound(self, canonical: str, book_words: Dict[str, str]) -> Optional[Dict[str, Any]]:
        if canonical in self.never_split or canonical in self.forbidden_compounds:
            return None

        if "-" in canonical:
            parts = [p for p in canonical.split("-") if p]
            if len(parts) == 2:
                left, right = parts
                l_pre = next((p for p in self.prefixes if any(v["form"].rstrip("-") == left for v in p["variants"])), None)
                l_gloss = l_pre["meaning"] if l_pre else self.base_lexicon.get(left, book_words.get(left, left))
                r_gloss = self.base_lexicon.get(right, book_words.get(right, right))
                segs = [
                    {
                        "text": left,
                        "type": "prefix" if l_pre else "base",
                        "morphemeId": l_pre["id"] if l_pre else f"base:{left}",
                        "gloss": l_gloss,
                    },
                    {
                        "text": right,
                        "type": "base",
                        "morphemeId": f"base:{right}",
                        "gloss": r_gloss,
                    },
                ]
                return {
                    "subType": "compound",
                    "formationType": "compound",
                    "familyId": f"comp:{left}" if l_pre else "comp:dual",
                    "confidence": 0.96,
                    "segments": segs,
                    "method": "hyphen_compound",
                }

        for pref_str, pref_gloss in self.productive_compound_prefixes:
            if canonical.startswith(pref_str) and len(canonical) > len(pref_str) + 2:
                rest = canonical[len(pref_str):]
                rest_gloss = book_words.get(rest) or self.base_lexicon.get(rest)
                if not rest_gloss or len(rest) < 3:
                    continue
                if pref_str == "in" and rest not in ("born", "sight", "put", "come", "door", "land", "take", "side", "mate", "ward"):
                    continue
                if pref_str == "off" and rest not in ("spring", "set", "beat", "shore", "side"):
                    continue
                if pref_str == "by" and rest not in ("pass", "stander", "way", "product"):
                    continue
                if pref_str == "up" and rest not in ("hold", "date", "grade", "rising", "set", "side", "stairs", "stream", "town", "ward", "right", "lift", "load", "roar"):
                    continue
                if pref_str == "sub" and rest not in ("title", "way", "conscious", "marine", "set", "group", "urb", "text"):
                    continue
                if pref_str == "non" and rest not in ("sense", "profit", "stop", "fiction", "resident", "violent"):
                    continue
                if pref_str == "mis" and rest not in ("lead", "fortune", "take", "use", "understand", "place", "conduct", "judge", "trust", "read", "fit", "fire", "hap"):
                    continue
                if pref_str == "mid" and rest not in ("night", "day", "way", "term", "point", "field", "land", "summer", "winter"):
                    continue
                if pref_str == "plat" and rest != "form":
                    continue
                if pref_str == "snap" and rest != "shot":
                    continue
                if pref_str == "nick" and rest != "name":
                    continue
                if pref_str == "where" and rest not in ("by", "as", "abouts", "fore", "in", "of", "on", "to", "upon"):
                    continue
                if pref_str == "live" and rest != "stock":
                    continue
                if pref_str == "will" and rest != "power":
                    continue
                if pref_str == "mile" and rest != "stone":
                    continue
                if pref_str == "land" and rest not in ("mark", "scape", "lord", "slide", "fill", "mine"):
                    continue
                if pref_str == "pipe" and rest != "line":
                    continue
                if pref_str == "head" and rest not in ("quarters", "line", "phone", "ache", "master", "way"):
                    continue
                if pref_str == "high" and rest not in ("light", "way", "land", "tech"):
                    continue
                if pref_str == "spot" and rest != "light":
                    continue
                if pref_str == "safe" and rest not in ("guard", "ty", "keep"):
                    continue

                p_obj = next((p for p in self.prefixes if any(v["form"] == pref_str for v in p["variants"])), None)
                segs = [
                    {
                        "text": pref_str,
                        "type": "prefix" if p_obj else "base",
                        "morphemeId": p_obj["id"] if p_obj else f"base:{pref_str}",
                        "gloss": p_obj["meaning"] if p_obj else pref_gloss,
                    },
                    {
                        "text": rest,
                        "type": "base",
                        "morphemeId": f"base:{rest}",
                        "gloss": rest_gloss,
                    },
                ]
                fam = f"comp:{pref_str}" if pref_str in ("over", "under", "fore", "out", "up", "with", "down") else "comp:dual"
                return {
                    "subType": "compound",
                    "formationType": "compound",
                    "familyId": fam,
                    "confidence": 0.94,
                    "segments": segs,
                    "method": "prefix_compound",
                }
        return None

    # ---------- Stage 1b: Dual-Word Closed Compounds (after bound-root check!) ----------
    def _try_dual_compound(self, canonical: str, book_words: Dict[str, str]) -> Optional[Dict[str, Any]]:
        if canonical in self.never_split or canonical in self.forbidden_compounds or "-" in canonical:
            return None
        if canonical == "pastime":
            return {
                "subType": "compound",
                "formationType": "compound",
                "familyId": "comp:dual",
                "confidence": 0.92,
                "segments": [
                    {"text": "pas(t)", "type": "base", "morphemeId": "base:past", "gloss": "消磨/过去"},
                    {"text": "time", "type": "base", "morphemeId": "base:time", "gloss": "时间"},
                ],
                "method": "dual_compound",
            }
        if canonical == "handicraft":
            return {
                "subType": "compound",
                "formationType": "compound",
                "familyId": "comp:dual",
                "confidence": 0.94,
                "segments": [
                    {"text": "handi", "type": "base", "morphemeId": "base:hand", "gloss": "手工/手"},
                    {"text": "craft", "type": "base", "morphemeId": "base:craft", "gloss": "工艺/手艺"},
                ],
                "method": "dual_compound",
            }
        if canonical == "lawsuit":
            return {
                "subType": "compound",
                "formationType": "compound",
                "familyId": "comp:dual",
                "confidence": 0.94,
                "segments": [
                    {"text": "law", "type": "base", "morphemeId": "base:law", "gloss": "法律"},
                    {"text": "suit", "type": "base", "morphemeId": "base:suit", "gloss": "诉讼"},
                ],
                "method": "dual_compound",
            }

        SHORT_LEFT_OK = {"lay", "set", "law", "air", "sea", "sun", "key", "pay", "tax", "war", "web", "net", "eye", "ear", "arm", "day", "end", "run", "box", "top", "new", "old", "hot", "low", "big", "red", "ice", "oil", "gas"}
        SHORT_RIGHT_OK = {"out", "man", "way", "day", "end", "box", "top", "set", "fit", "cut", "run", "bus", "law", "war", "tax", "pay", "net", "web", "key", "map", "bar", "bag", "bed", "car", "cup", "hat", "job", "log", "pad", "pan", "pen", "pin", "pot", "rod", "row", "saw", "tin", "tip", "tub", "van"}
        BAD_RIGHT = {
            "ment", "less", "ness", "able", "ible", "ship", "hood", "some", "ward", "wise",
            "tion", "sion", "ence", "ance", "ious", "eous", "ical", "ally", "ring", "ting",
            "sing", "ling", "king", "wing", "land", "ster", "teen", "fold",
            "rate", "mate", "late", "date", "gate", "fate", "hate", "state", "plate",
            "rupt", "script", "meter", "graph", "scope", "sphere", "press", "port", "form",
            "tract", "dict", "duct", "ject", "miss", "mit", "pose", "spect", "vent", "vert", "vers",
        }

        for i in range(3, len(canonical) - 2):
            left, right = canonical[:i], canonical[i:]
            if len(left) == 3 and left not in SHORT_LEFT_OK:
                continue
            if len(right) == 3 and right not in SHORT_RIGHT_OK:
                continue
            if right in BAD_RIGHT:
                continue
            lg = self.base_lexicon.get(left) or book_words.get(left)
            rg = self.base_lexicon.get(right) or book_words.get(right)
            if lg and rg:
                return {
                    "subType": "compound",
                    "formationType": "compound",
                    "familyId": "comp:dual",
                    "confidence": 0.90,
                    "segments": [
                        {"text": left, "type": "base", "morphemeId": f"base:{left}", "gloss": lg},
                        {"text": right, "type": "base", "morphemeId": f"base:{right}", "gloss": rg},
                    ],
                    "method": "dual_compound",
                }
        return None

    # ---------- Stage 2: Bound-Root Lattice Search ----------
    def _match_root_core(self, core: str, full_word: str, has_affix: bool) -> Optional[Tuple[Dict[str, Any], str, float]]:
        best = None
        for v_form, r_obj in self.root_variants:
            rid = r_obj["id"]
            if full_word in self.root_exclusions.get(rid, set()):
                continue
            if r_obj.get("requiresAffix") and not has_affix:
                continue
            score = 0.0
            matched_text = core
            if core == v_form:
                score = 0.96
            elif core == v_form + "e" and len(v_form) >= 3:
                score = 0.94
            elif core == v_form + v_form[-1] and len(v_form) >= 3 and v_form[-1] in "bdglmnprst":
                score = 0.92
            elif len(core) == len(v_form) + 1 and core.startswith(v_form) and core[-1] in "aeiou":
                score = 0.89
            elif len(core) == len(v_form) + 2 and core.startswith(v_form) and core[len(v_form):] in ("at", "it", "ut", "ul", "in", "en", "er", "or", "is", "ur", "ic", "ar"):
                if len(v_form) >= 4:
                    score = 0.86
            elif len(v_form) >= 4 and not core.endswith("e") and v_form == core + "e":
                score = 0.90
            if score > 0:
                rank = score + min(len(v_form), 8) * 0.015
                if best is None or rank > best[2]:
                    best = (r_obj, matched_text, rank)
        return best

    def _try_multi_root(self, canonical: str, pos_tags: List[str]) -> Optional[Dict[str, Any]]:
        if canonical in self.never_split or "-" in canonical or " " in canonical or len(canonical) < 7:
            return None
        best = None
        best_rank = -1.0

        pref_opts = [
            (ps, rem)
            for ps, rem in self._peel_prefixes(canonical, pos_tags)
            if len(ps) == 0 or (len(ps) == 1 and len(ps[0]["text"]) >= 2)
        ]

        for pre_segs, rem_after_pre in pref_opts:
            for core, suf_segs in self._peel_suffixes(rem_after_pre, pos_tags, 0, True):
                if len(core) < 6:
                    continue
                for i in range(3, len(core) - 2):
                    left, right = core[:i], core[i:]
                    if len(left) < 4 and len(right) < 4:
                        continue
                    m1 = self._match_root_core(left, canonical, has_affix=True)
                    if not m1:
                        continue
                    m2 = self._match_root_core(right, canonical, has_affix=True)
                    if not m2:
                        continue
                    r1, t1, rk1 = m1
                    r2, t2, rk2 = m2
                    if r1["id"] == r2["id"]:
                        continue
                    raw1 = rk1 - min(len(t1), 8) * 0.015
                    raw2 = rk2 - min(len(t2), 8) * 0.015
                    if raw1 < 0.87 or raw2 < 0.89:
                        continue
                    total_rank = rk1 + rk2 + (0.02 if pre_segs else 0.0) + (0.02 if suf_segs else 0.0)
                    if total_rank > best_rank:
                        best_rank = total_rank
                        best = {
                            "subType": "root_family",
                            "formationType": "multi_root",
                            "familyId": r2["id"],
                            "secondaryFamilyIds": [r1["id"]],
                            "confidence": 0.93,
                            "segments": pre_segs + [
                                {"text": t1, "type": "root", "morphemeId": r1["id"], "gloss": r1["meaning"]},
                                {"text": t2, "type": "root", "morphemeId": r2["id"], "gloss": r2["meaning"]},
                            ] + suf_segs,
                            "method": "multi_root",
                        }
        return best

    def _try_bound_root(self, canonical: str, pos_tags: List[str]) -> Optional[Dict[str, Any]]:
        if canonical in self.never_split or "-" in canonical or " " in canonical:
            return None

        best_parse = None
        best_rank = -1.0

        for pre_segs, rem_after_pre in self._peel_prefixes(canonical, pos_tags):
            for core, suf_segs in self._peel_suffixes(rem_after_pre, pos_tags, 0, True):
                has_affix = bool(pre_segs or suf_segs)
                m = self._match_root_core(core, canonical, has_affix)
                if not m:
                    continue
                r_obj, root_txt, match_rank = m
                penalty = 0.0
                if any(len(ps["text"]) == 1 for ps in pre_segs):
                    p0 = pre_segs[0]["text"]
                    if p0 == "e" and r_obj["id"] in self.shared_e_roots:
                        penalty += 0.01
                    elif p0 == "a" and r_obj["id"] in self.shared_a_roots:
                        penalty += 0.01
                    elif p0 == "o" and r_obj["id"] == "root:mit":
                        penalty += 0.01
                    else:
                        penalty += 0.20
                if len(pre_segs) == 2:
                    penalty += 0.015
                bonus = (0.04 if pre_segs else 0.0) + (0.02 if suf_segs else 0.0)
                total_rank = match_rank + bonus - penalty
                if total_rank > best_rank:
                    best_rank = total_rank
                    disp_root = root_txt
                    if pre_segs and not canonical[sum(len(p["text"].replace("(s)", "")) for p in pre_segs):].startswith(root_txt):
                        if root_txt.startswith("s"):
                            disp_root = f"(s){root_txt[1:]}"
                    segs = pre_segs + [{
                        "text": disp_root,
                        "type": "root",
                        "morphemeId": r_obj["id"],
                        "gloss": r_obj["meaning"],
                    }] + suf_segs
                    conf = min(0.98, max(0.70, match_rank - penalty))
                    best_parse = {
                        "subType": "root_family",
                        "formationType": "full_root",
                        "familyId": r_obj["id"],
                        "confidence": round(conf, 3),
                        "segments": segs,
                        "method": "bound_root",
                    }

        if best_parse is None or best_parse["confidence"] < 0.82:
            hybrid = self._try_root_hybrid(canonical, pos_tags)
            if hybrid:
                return hybrid

        if best_parse and best_parse["confidence"] >= 0.78:
            return best_parse
        return None

    def _try_root_hybrid(self, canonical: str, pos_tags: List[str]) -> Optional[Dict[str, Any]]:
        HYBRID_LEFT = {
            "bank": ("base:bank", "银行/资金"),
            "main": ("root:man", "手/掌握"),
            "manu": ("root:man", "手"),
            "therm": ("root:therm", "热/温度"),
            "thermo": ("root:therm", "热/温度"),
            "carbo": ("base:carbon", "碳"),
            "bureau": ("base:bureau", "官署/局"),
            "demo": ("root:dem", "人民/大众"),
            "hemi": ("pre:hemi", "半"),
            "atmo": ("base:air", "蒸汽/大气"),
            "loco": ("root:loc", "地方/位置"),
            "metro": ("base:city", "母城/大都市"),
            "acu": ("base:sharp", "针/尖"),
            "eco": ("pre:eco", "生态"),
            "ideo": ("base:idea", "观念/思想"),
            "method": ("base:method", "方法"),
            "arch": ("root:arch", "首位/建筑"),
            "auto": ("pre:auto", "自动"),
            "multi": ("pre:multi", "多"),
            "homo": ("pre:homo", "相同"),
            "proto": ("pre:proto", "原始"),
            "mono": ("pre:mono", "单一"),
            "stereo": ("base:stereo", "固定/刻板"),
            "mal": ("pre:mal", "坏/不当"),
            "bene": ("pre:bene", "好/有益"),
            "equi": ("pre:equi", "相等"),
            "tele": ("pre:co_extra", "远距离"),
            "bio": ("root:bio", "生命"),
            "geo": ("base:earth", "地球"),
            "micro": ("pre:mini", "微小"),
            "macro": ("base:large", "宏观"),
            "psycho": ("base:mind", "心理"),
            "socio": ("base:social", "社会"),
            "chrono": ("root:chron", "时间"),
            "hydro": ("root:hydr", "水"),
            "photo": ("base:light", "光"),
            "astro": ("base:star", "星辰"),
            "cardio": ("base:heart", "心脏"),
            "neuro": ("base:nerve", "神经"),
            "philo": ("base:love", "爱"),
            "anthropo": ("base:human", "人类"),
            "pesti": ("base:pest", "害虫"),
        }
        for left, (lid, lgloss) in sorted(HYBRID_LEFT.items(), key=lambda x: len(x[0]), reverse=True):
            if canonical.startswith(left) and len(canonical) > len(left) + 2:
                rest = canonical[len(left):]
                for core, suf_segs in self._peel_suffixes(rest, pos_tags, 0, True):
                    m = self._match_root_core(core, canonical, has_affix=True)
                    if m:
                        r_obj, r_txt, _ = m
                        ltype = "prefix" if lid.startswith("pre:") else ("root" if lid.startswith("root:") else "base")
                        is_multi = (ltype == "root" and lid != r_obj["id"])
                        segs = [
                            {"text": left, "type": ltype, "morphemeId": lid, "gloss": lgloss},
                            {"text": r_txt, "type": "root", "morphemeId": r_obj["id"], "gloss": r_obj["meaning"]},
                        ] + suf_segs
                        out_h: Dict[str, Any] = {
                            "subType": "root_family",
                            "formationType": "multi_root" if is_multi else "full_root",
                            "familyId": r_obj["id"],
                            "confidence": 0.93,
                            "segments": segs,
                            "method": "hybrid_root",
                        }
                        if is_multi:
                            out_h["secondaryFamilyIds"] = [lid]
                        return out_h
                    if core in self.base_lexicon and len(core) >= 4 and core not in self.free_base_blacklist and canonical not in self.free_base_exclusions:
                        ltype = "prefix" if lid.startswith("pre:") else ("root" if lid.startswith("root:") else "base")
                        segs = [
                            {"text": left, "type": ltype, "morphemeId": lid, "gloss": lgloss},
                            {"text": core, "type": "base", "morphemeId": f"base:{core}", "gloss": self.base_lexicon[core]},
                        ] + suf_segs
                        fam = lid if lid.startswith("root:") else f"base:{core}"
                        return {
                            "subType": "root_family" if lid.startswith("root:") else "base_chain",
                            "formationType": "full_root" if lid.startswith("root:") else "affix_word",
                            "familyId": fam,
                            "confidence": 0.90,
                            "segments": segs,
                            "method": "hybrid_base",
                        }
        return None

    # ---------- Stage 3: Free-Base Derivational Graph ----------
    def _try_free_base(
        self,
        canonical: str,
        pos_tags: List[str],
        definition: str,
        book_words: Dict[str, str],
    ) -> Optional[Dict[str, Any]]:
        if (
            canonical in self.never_split
            or canonical in self.free_base_exclusions
            or "-" in canonical
            or " " in canonical
            or len(canonical) < 5
        ):
            return None

        best = None
        best_score = -1.0

        IN_DIR_FREE_BASES = (
            "debt", "flame", "form", "spire", "volve", "jure", "land", "door", "side",
            "sight", "born", "bound", "come", "put", "take", "grain", "graft", "vest",
            "voice", "case", "cage", "close", "cline", "crease", "prison",
        )
        pref_opts: List[Tuple[List[Dict[str, Any]], str]] = [([], canonical)]
        for pre_segs, rem in self._peel_prefixes(canonical, pos_tags):
            if len(pre_segs) == 1:
                p0 = pre_segs[0]
                mid = p0["morphemeId"]
                if len(p0["text"]) >= 2:
                    if mid in self.free_base_prefixes:
                        pref_opts.append((pre_segs, rem))
                    elif mid == "pre:in_dir" and any(rem.startswith(k) for k in IN_DIR_FREE_BASES):
                        pref_opts.append((pre_segs, rem))
                elif p0["text"] == "a" and mid == "pre:a_on" and rem in self.a_free_bases:
                    pref_opts.append((pre_segs, rem))

        for pre_segs, rem_after_pre in pref_opts:
            for core, suf_segs in self._peel_suffixes(rem_after_pre, pos_tags, 0, False):
                if not pre_segs and not suf_segs:
                    continue
                suf_form = suf_segs[0]["text"] if suf_segs else ""
                outer_suf = self.suffix_by_id.get(suf_segs[-1]["morphemeId"]) if suf_segs else None
                if outer_suf and not self._is_suffix_pos_compatible(outer_suf, suf_segs[-1]["text"], pos_tags, definition, False):
                    continue
                cands = self._restore_base_candidates(core, suf_form)
                for base in cands:
                    if base == canonical or len(base) < 3:
                        continue
                    if base in self.free_base_blacklist:
                        continue
                    in_book = base in book_words
                    in_lex = base in self.base_lexicon
                    if not (in_book or in_lex):
                        continue
                    is_short_ok = base in self.free_base_short_allow
                    if len(base) == 3 and not is_short_ok:
                        continue
                    if not pre_segs and len(suf_segs) == 1 and suf_form in ("er", "or", "ar", "al", "ic", "y", "en", "ed") and not in_book and len(base) <= 5 and not is_short_ok:
                        continue
                    if pre_segs and not suf_segs and not in_book and len(base) <= 5 and not is_short_ok:
                        continue
                    is_whitelisted_in_dir = bool(pre_segs and pre_segs[0]["morphemeId"] == "pre:in_dir" and base in IN_DIR_FREE_BASES)
                    if pre_segs and suf_segs and not in_book and len(base) <= 5 and not is_whitelisted_in_dir and not is_short_ok:
                        continue

                    gloss = self.base_lexicon.get(base) or book_words[base]
                    score = 0.80 + (0.12 if in_book else 0.0) + (0.025 if (pre_segs and suf_segs) else 0.0) + min(len(base), 8) * 0.02
                    if score > best_score:
                        best_score = score
                        disp_core = core
                        pre_len = sum(len(p["text"].replace("(s)", "")) for p in pre_segs)
                        if pre_segs and not canonical[pre_len:].startswith(core) and core.startswith("s"):
                            disp_core = f"(s){core[1:]}"
                        segs = pre_segs + [{
                            "text": disp_core,
                            "type": "base",
                            "morphemeId": f"base:{base}",
                            "gloss": gloss,
                        }] + suf_segs
                        best = {
                            "subType": "base_chain",
                            "formationType": "affix_word",
                            "familyId": f"base:{base}",
                            "confidence": round(min(0.96, score), 3),
                            "segments": segs,
                            "baseWord": base,
                            "method": "free_base",
                        }
        return best

    # ---------- Stage 3b: High-Precision Partial Affix Hint (L4 Semi-Transparent) ----------
    def _try_partial_affix(self, canonical: str, pos_tags: List[str], definition: str) -> Optional[Dict[str, Any]]:
        if (
            canonical in self.never_split
            or canonical in self.partial_affix_exclusions
            or len(canonical) < 6
            or not re.match(r"^[a-z]+$", canonical)
        ):
            return None

        best = None
        best_score = -1.0

        pref_opts: List[Tuple[List[Dict[str, Any]], str]] = [([], canonical)]
        for pre_segs, rem in self._peel_prefixes(canonical, pos_tags):
            if len(pre_segs) != 1:
                continue
            p0 = pre_segs[0]
            if p0["morphemeId"] not in self.partial_affix_prefixes:
                continue
            if len(p0["text"]) < 2:
                continue
            if len(p0["text"]) == 2 and len(rem) < 5:
                continue
            if len(p0["text"]) >= 3 and len(rem) < 4:
                continue
            pref_opts.append((pre_segs, rem))

        for pre_segs, rem_after_pre in pref_opts:
            suf_opts: List[Tuple[str, List[Dict[str, Any]]]] = [(rem_after_pre, [])]
            for stem, suf_segs in self._peel_suffixes(rem_after_pre, pos_tags, 0, False):
                if len(suf_segs) != 1:
                    continue
                s0 = suf_segs[0]
                if s0["morphemeId"] not in self.partial_affix_suffixes:
                    continue
                s_obj = self.suffix_by_id.get(s0["morphemeId"])
                if not s_obj:
                    continue
                if not self._is_suffix_pos_compatible(s_obj, s0["text"], pos_tags, definition, True):
                    continue
                if len(s0["text"]) <= 2 and len(stem) < 4:
                    continue
                if len(s0["text"]) >= 3 and len(stem) < 3:
                    continue
                suf_opts.append((stem, suf_segs))

            for stem, suf_segs in suf_opts:
                if not pre_segs and not suf_segs:
                    continue
                if pre_segs and not suf_segs and pre_segs[0]["morphemeId"] not in self.partial_standalone_prefixes:
                    continue
                if not re.search(r"[aeiouy]", stem):
                    continue

                pre_len = sum(len(p["text"]) for p in pre_segs)
                suf_len = sum(len(s["text"]) for s in suf_segs)
                score = (
                    (0.78 if (pre_segs and suf_segs) else (0.72 if suf_segs else 0.68))
                    + min(suf_len, 6) * 0.015
                    + min(pre_len, 5) * 0.01
                )
                if score > best_score:
                    best_score = score
                    best = {
                        "subType": "partial_affix",
                        "formationType": "partial_affix",
                        "familyId": None,
                        "confidence": round(min(0.86, score), 3),
                        "segments": pre_segs + [
                            {"text": stem, "type": "stem", "morphemeId": "", "gloss": "词干·整体记"}
                        ] + suf_segs,
                        "method": "partial_affix",
                    }
        return best

    # ---------- Stage 4: Deterministic Semantic Bridge Synthesizer ----------
    def _build_formula_and_bridge(
        self,
        word: str,
        definition: str,
        segments: List[Dict[str, Any]],
        sub_type: str,
    ) -> Tuple[str, str]:
        core_def = extract_core_gloss(definition)
        formula_parts = []
        for seg in segments:
            sg = short_gloss_for_formula(seg["gloss"])
            formula_parts.append(f"{seg['text']}({sg})" if sg else seg["text"])
        formula = " + ".join(formula_parts)

        prefixes = [s for s in segments if s["type"] == "prefix"]
        roots = [s for s in segments if s["type"] == "root"]
        bases = [s for s in segments if s["type"] == "base"]
        stems = [s for s in segments if s["type"] == "stem"]
        suffixes = [s for s in segments if s["type"] == "suffix"]

        def _pre_phrase(p_seg: Dict[str, Any]) -> str:
            p_obj = self.prefix_by_id.get(p_seg["morphemeId"])
            return p_obj["bridge"] if p_obj else short_gloss_for_formula(p_seg["gloss"])

        def _suf_phrase(s_seg: Dict[str, Any]) -> str:
            s_obj = self.suffix_by_id.get(s_seg["morphemeId"])
            return s_obj["bridge"] if s_obj else short_gloss_for_formula(s_seg["gloss"])

        if sub_type == "partial_affix" or stems:
            stem_txt = stems[0]["text"] if stems else ""
            if prefixes and suffixes:
                p_str = " + ".join(_pre_phrase(p) for p in prefixes)
                s_str = "、".join(_suf_phrase(s) for s in suffixes)
                return formula, f"含前缀（{p_str}）与后缀（{s_str}）线索，中间词干「{stem_txt}」建议结合释义「{core_def}」整体记忆"
            if prefixes:
                p_str = " + ".join(_pre_phrase(p) for p in prefixes)
                return formula, f"含前缀（{p_str}）方向提示，剩余词干「{stem_txt}」建议结合释义「{core_def}」整体记忆"
            if suffixes:
                s_str = "、".join(_suf_phrase(s) for s in suffixes)
                return formula, f"含后缀（{s_str}）词性提示，前半词干「{stem_txt}」建议结合释义「{core_def}」整体记忆"
            return formula, f"词缀特征提示 → 「{core_def}」"

        if sub_type == "compound":
            part_meanings = [short_gloss_for_formula(s["gloss"], 10) for s in segments]
            if len(part_meanings) == 2:
                literal = f"由「{part_meanings[0]}」与「{part_meanings[1]}」组合而成"
            else:
                literal = "由" + " + ".join(f"「{m}」" for m in part_meanings) + "组合而成"
            bridge = f"{literal} → 引申为「{core_def}」" if core_def else literal
            return formula, bridge

        if len(roots) >= 2:
            r_desc = " + ".join(f"「{short_gloss_for_formula(r['gloss'], 10)}」" for r in roots)
            extra_parts = []
            if prefixes:
                extra_parts.append(f"前缀（{' + '.join(_pre_phrase(p) for p in prefixes)}）")
            if suffixes:
                extra_parts.append(f"后缀（{'、'.join(_suf_phrase(s) for s in suffixes)}）")
            extra = "与".join(extra_parts)
            if extra:
                return formula, f"双词根{r_desc}结合{extra} → 组合派生为「{core_def}」"
            return formula, f"双词根{r_desc}直接复合 → 引申为「{core_def}」"

        if roots:
            core_sem = "「" + " / ".join(short_gloss_for_formula(r["gloss"], 12) for r in roots) + "」"
            if prefixes and suffixes:
                p_str = " + ".join(_pre_phrase(p) for p in prefixes)
                s_str = "、".join(_suf_phrase(s) for s in suffixes)
                bridge = f"{p_str} + 词根{core_sem}（{s_str}）→ 引申为「{core_def}」"
            elif prefixes:
                p_str = " + ".join(_pre_phrase(p) for p in prefixes)
                bridge = f"{p_str} + 词根{core_sem} → 组合意象引申为「{core_def}」"
            elif suffixes:
                s_str = "、".join(_suf_phrase(s) for s in suffixes)
                bridge = f"词根{core_sem} + {s_str} → 派生出「{core_def}」"
            else:
                bridge = f"核心词根{core_sem}直接构词 → 表示「{core_def}」"
            return formula, bridge

        if bases:
            base_g = short_gloss_for_formula(bases[0]["gloss"], 12)
            if prefixes and suffixes:
                p_str = " + ".join(_pre_phrase(p) for p in prefixes)
                s_str = "、".join(_suf_phrase(s) for s in suffixes)
                bridge = f"词基「{base_g}」加前缀（{p_str}）与后缀（{s_str}）→ 派生为「{core_def}」"
            elif prefixes:
                p_str = " + ".join(_pre_phrase(p) for p in prefixes)
                if prefixes[0]["morphemeId"] in ("pre:un", "pre:in_neg", "pre:non", "pre:dis"):
                    bridge = f"词基「{base_g}」加否定前缀（{p_str}）→ 词义取反为「{core_def}」"
                else:
                    bridge = f"词基「{base_g}」加前缀（{p_str}）→ 词义延伸为「{core_def}」"
            elif suffixes:
                s_str = "、".join(_suf_phrase(s) for s in suffixes)
                bridge = f"词基「{base_g}」经{s_str} → 派生为「{core_def}」"
            else:
                bridge = f"核心词基「{base_g}」→ 「{core_def}」"
            return formula, bridge

        return formula, f"构词组合 → 「{core_def}」"

    # ---------- Phonetics / IPA Resolver (Mirrors web/src/engine/phonetics.ts) ----------
    def _fallback_word_to_ipa(self, word: str) -> str:
        w = re.sub(r"[^a-z]", "", word.lower())
        if not w:
            return ""
        rules = [
            ("tion", "ʃən"), ("sion", "ʒən"), ("cious", "ʃəs"), ("tious", "ʃəs"),
            ("ough", "ɔː"), ("igh", "aɪ"), ("tch", "tʃ"), ("dge", "dʒ"),
            ("ear", "ɪər"), ("air", "eər"), ("eer", "ɪər"), ("ure", "jʊər"),
            ("ch", "tʃ"), ("sh", "ʃ"), ("th", "θ"), ("ph", "f"), ("wh", "w"),
            ("ng", "ŋ"), ("ck", "k"), ("qu", "kw"), ("kn", "n"), ("wr", "r"),
            ("ee", "iː"), ("ea", "iː"), ("oo", "uː"), ("ai", "eɪ"), ("ay", "eɪ"),
            ("oi", "ɔɪ"), ("oy", "ɔɪ"), ("ou", "aʊ"), ("ow", "əʊ"), ("au", "ɔː"),
            ("aw", "ɔː"), ("ie", "iː"), ("ei", "eɪ"), ("ar", "ɑːr"), ("or", "ɔːr"),
            ("er", "ər"), ("ir", "ɜːr"), ("ur", "ɜːr"),
        ]
        out = []
        i = 0
        ln = len(w)
        while i < ln:
            if i == ln - 1 and w[i] == "e" and ln > 2 and w[i - 1] not in "aeiou":
                i += 1
                continue
            hit = False
            for pat, rep in rules:
                if w.startswith(pat, i):
                    out.append(rep)
                    i += len(pat)
                    hit = True
                    break
            if hit:
                continue
            if i + 1 < ln and w[i] == w[i + 1] and w[i] not in "aeiou":
                i += 1
                continue
            ch = w[i]
            nxt = w[i + 1] if i + 1 < ln else ""
            is_magic_e = (i + 2 == ln - 1) and (w[ln - 1] == "e") and (nxt not in "aeiou")
            if ch == "c": out.append("s" if nxt in "eiy" else "k")
            elif ch == "g": out.append("dʒ" if nxt in "eiy" else "ɡ")
            elif ch == "x": out.append("ks")
            elif ch == "y": out.append("j" if i == 0 else ("iː" if i == ln - 1 else "ɪ"))
            elif ch == "a": out.append("eɪ" if is_magic_e else "æ")
            elif ch == "e": out.append("iː" if is_magic_e else "e")
            elif ch == "i": out.append("aɪ" if is_magic_e else "ɪ")
            elif ch == "o": out.append("əʊ" if is_magic_e else "ɒ")
            elif ch == "u": out.append("juː" if is_magic_e else "ʌ")
            elif ch in "pbtdkfvszhmnlrw": out.append(ch)
            elif ch == "j": out.append("dʒ")
            elif ch == "q": out.append("k")
            i += 1
        return "".join(out)

    def resolve_word_ipa(self, canonical: str) -> str:
        w = (canonical or "").strip().lower()
        if not w:
            return ""
        if w in self.ipa_dict:
            return self.ipa_dict[w]
        if " " in w:
            return " ".join(self.resolve_word_ipa(p) for p in w.split() if p)
        if "-" in w:
            return "".join(self.resolve_word_ipa(p) for p in w.split("-") if p)
        if w.endswith("ise") and (w[:-3] + "ize") in self.ipa_dict:
            return self.ipa_dict[w[:-3] + "ize"]
        if "our" in w and w.replace("our", "or") in self.ipa_dict:
            return self.ipa_dict[w.replace("our", "or")]
        if w.endswith("s") and len(w) > 3 and w[:-1] in self.ipa_dict:
            base = self.ipa_dict[w[:-1]]
            tail = base[-1:]
            return base + ("s" if tail in "ptkfθ" else ("ɪz" if tail in "szʃʒ" else "z"))
        if w.endswith("ed") and len(w) > 4:
            stem = self.ipa_dict.get(w[:-2]) or self.ipa_dict.get(w[:-1])
            if stem:
                tail = stem[-1:]
                return stem + ("ɪd" if tail in ("t", "d") else ("t" if tail in "pkfθsʃ" else "d"))
        if w.endswith("ing") and len(w) > 5:
            stem = self.ipa_dict.get(w[:-3]) or self.ipa_dict.get(w[:-3] + "e")
            if stem:
                return stem + "ɪŋ"
        if w.endswith("ly") and len(w) > 4 and w[:-2] in self.ipa_dict:
            return self.ipa_dict[w[:-2]] + "liː"
        if w.endswith("ness") and len(w) > 6 and w[:-4] in self.ipa_dict:
            return self.ipa_dict[w[:-4]] + "nəs"
        if w.endswith("ment") and len(w) > 6 and w[:-4] in self.ipa_dict:
            return self.ipa_dict[w[:-4]] + "mənt"
        return self._fallback_word_to_ipa(w)

    # ---------- Full Book Pipeline ----------
    def analyze_book(self, vocab_data: Dict[str, Any]) -> Dict[str, Any]:
        entries = vocab_data["entries"]
        book_words: Dict[str, str] = {}
        for e in entries:
            c = canonicalize_word(e["word"])
            if c and c not in book_words:
                book_words[c] = extract_core_gloss(e["definition"], max_len=14, strip_parens=True)

        analyzed: List[Dict[str, Any]] = []
        canon_counts: Dict[str, int] = defaultdict(int)
        for idx, e in enumerate(entries):
            raw_w = e["word"]
            defn = e["definition"]
            canon = canonicalize_word(raw_w)
            pos_tags = detect_pos_tags(defn)

            # Priority: 1a. Prefix Compound -> 2a. Bound Root -> 2b. Multi Root -> 1b. Dual Compound -> 3a. Free Base -> 3b. Partial Affix
            res = self._try_prefix_compound(canon, book_words)
            if res is None:
                res = self._try_bound_root(canon, pos_tags)
            if res is None:
                res = self._try_multi_root(canon, pos_tags)
            if res is None:
                res = self._try_dual_compound(canon, book_words)
            if res is None:
                res = self._try_free_base(canon, pos_tags, defn, book_words)

            if canon:
                canon_counts[canon] += 1
                occ = canon_counts[canon]
                wid = f"w:{canon}" if occ == 1 else f"w:{canon}#{occ}"
            else:
                wid = f"w:row_{e['row']}"
            ipa = self.resolve_word_ipa(canon)
            if res:
                formula, bridge = self._build_formula_and_bridge(raw_w, defn, res["segments"], res["subType"])
                entry_obj: Dict[str, Any] = {
                    "id": wid,
                    "row": e["row"],
                    "word": raw_w,
                    "canonical": canon,
                    "ipa": ipa,
                    "definition": defn,
                    "isDuplicate": e.get("isDuplicate", False),
                    "track": "derivative",
                    "subType": res["subType"],
                    "formationType": res["formationType"],
                    "familyId": res["familyId"],
                    "confidence": res["confidence"],
                    "segments": res["segments"],
                    "formula": formula,
                    "bridge": bridge,
                    "method": res["method"],
                    "confusables": [],
                }
                if res.get("secondaryFamilyIds"):
                    entry_obj["secondaryFamilyIds"] = res["secondaryFamilyIds"]
                analyzed.append(entry_obj)
            else:
                partial = self._try_partial_affix(canon, pos_tags, defn)
                if partial:
                    formula, bridge = self._build_formula_and_bridge(raw_w, defn, partial["segments"], "partial_affix")
                    analyzed.append({
                        "id": wid,
                        "row": e["row"],
                        "word": raw_w,
                        "canonical": canon,
                        "ipa": ipa,
                        "definition": defn,
                        "isDuplicate": e.get("isDuplicate", False),
                        "track": "standalone",
                        "subType": "partial_affix",
                        "formationType": "partial_affix",
                        "familyId": None,
                        "confidence": partial["confidence"],
                        "segments": partial["segments"],
                        "formula": formula,
                        "bridge": bridge,
                        "method": partial["method"],
                        "confusables": [],
                    })
                else:
                    analyzed.append({
                        "id": wid,
                        "row": e["row"],
                        "word": raw_w,
                        "canonical": canon,
                        "ipa": ipa,
                        "definition": defn,
                        "isDuplicate": e.get("isDuplicate", False),
                        "track": "standalone",
                        "subType": "standalone",
                        "formationType": "pure_standalone",
                        "familyId": None,
                        "confidence": 0.0,
                        "segments": [],
                        "formula": "",
                        "bridge": "",
                        "method": "none",
                        "confusables": [],
                    })

        # Pass 2a: Parent Family Inheritance!
        canon_to_root_fam: Dict[str, str] = {}
        for item in analyzed:
            if item["familyId"] and item["familyId"].startswith("root:"):
                canon_to_root_fam[item["canonical"]] = item["familyId"]

        for item in analyzed:
            if item["familyId"] and item["familyId"].startswith("base:"):
                bw = item["familyId"].split(":", 1)[1]
                if bw in canon_to_root_fam:
                    item["familyId"] = canon_to_root_fam[bw]
                    item["subType"] = "root_family"

        # Pass 2b: Re-promote standalone/partial_affix base words that are the parent of a base_chain family!
        active_base_families = defaultdict(list)
        for item in analyzed:
            if item["track"] == "derivative" and item["familyId"] and item["familyId"].startswith("base:"):
                active_base_families[item["familyId"]].append(item["id"])

        for item in analyzed:
            bid = f"base:{item['canonical']}"
            if item["track"] == "standalone" and bid in active_base_families:
                core_g = extract_core_gloss(item["definition"], max_len=14, strip_parens=True)
                item["track"] = "derivative"
                item["subType"] = "base_chain"
                item["formationType"] = "affix_word"
                item["familyId"] = bid
                item["confidence"] = 0.95
                item["segments"] = [{
                    "text": item["canonical"],
                    "type": "base",
                    "morphemeId": bid,
                    "gloss": core_g,
                }]
                item["formula"] = f"{item['canonical']}({short_gloss_for_formula(core_g)})"
                item["bridge"] = "本词族核心词基，由此派生出同族其他词条"
                item["method"] = "base_head"

        # Pass 2c: Multi-root primary family optimization
        root_fam_counts: Dict[str, int] = defaultdict(int)
        for item in analyzed:
            if item["track"] == "derivative" and item["familyId"] and item["familyId"].startswith("root:"):
                root_fam_counts[item["familyId"]] += 1

        for item in analyzed:
            if item.get("formationType") == "multi_root" and item["familyId"] and item.get("secondaryFamilyIds"):
                primary_id = item["familyId"]
                alt_id = item["secondaryFamilyIds"][0]
                primary_count = root_fam_counts[primary_id] - 1
                alt_count = root_fam_counts[alt_id]
                if alt_count > primary_count:
                    item["familyId"] = alt_id
                    item["secondaryFamilyIds"] = [primary_id]
                    root_fam_counts[primary_id] = primary_count
                    root_fam_counts[alt_id] = alt_count + 1

        # Pass 3: Re-classify single-member families into single_root (preserves formationType!)
        fam_members = defaultdict(list)
        for item in analyzed:
            if item["track"] == "derivative" and item["familyId"]:
                fam_members[item["familyId"]].append(item)

        for fid, members in fam_members.items():
            if len(members) == 1:
                m = members[0]
                if m["subType"] in ("root_family", "base_chain"):
                    if len(m["segments"]) <= 1:
                        m["track"] = "standalone"
                        m["subType"] = "standalone"
                        m["formationType"] = "pure_standalone"
                        m["familyId"] = None
                        m["segments"] = []
                        m["formula"] = ""
                        m["bridge"] = ""
                    else:
                        m["subType"] = "single_root"

        # Pass 4: Build Word Families summary (deterministic family subType)
        fam_members_final = defaultdict(list)
        for item in analyzed:
            if item["track"] == "derivative" and item["familyId"]:
                fam_members_final[item["familyId"]].append(item)

        COMP_META = {
            "comp:over": ("over- 合成词族", "过度 / 越过 / 翻转 / 上方"),
            "comp:under": ("under- 合成词族", "在下方 / 不足 / 暗中"),
            "comp:fore": ("fore- 合成词族", "在前 / 预先"),
            "comp:out": ("out- 合成词族", "向外 / 超出 / 显著"),
            "comp:up": ("up- 合成词族", "向上 / 托举 / 更新"),
            "comp:down": ("down- 合成词族", "向下 / 走低"),
            "comp:with": ("with- 合成词族", "向后撤 / 顶住对抗"),
            "comp:dual": ("双实词透明合成组", "由两个独立常见实词直接组合"),
        }

        families = []
        for fid, members in fam_members_final.items():
            if fid.startswith("comp:"):
                sub_type = "compound"
            elif len(members) == 1:
                sub_type = "single_root"
            elif fid.startswith("root:"):
                sub_type = "root_family"
            else:
                sub_type = "base_chain"
            if fid.startswith("root:"):
                r = self.root_by_id.get(fid)
                title = r["display"] if r else fid
                meaning = r["meaning"] if r else ""
                mnemonic = r["mnemonic"] if r else ""
                origin = r["origin"] if r else ""
                morpheme_id = fid
            elif fid.startswith("base:"):
                bw = fid.split(":", 1)[1]
                title = bw
                meaning = self.base_lexicon.get(bw) or book_words.get(bw, "")
                mnemonic = f"以独立词基 {bw}（{meaning}）为中心加前后缀派生记忆"
                origin = "词缀 + 单词派生"
                morpheme_id = None
            elif fid in COMP_META:
                title, meaning = COMP_META[fid]
                mnemonic = "透明复合构词：直接将左右两部分的直观含义拼合联想"
                origin = "英语复合词"
                morpheme_id = None
            else:
                p = next((x for x in self.prefixes if fid == f"comp:{x['variants'][0]['form'].rstrip('-')}"), None)
                title = f"{fid.split(':',1)[1]}- 合成组"
                meaning = p["meaning"] if p else "合成词联想组"
                mnemonic = p["mnemonic"] if p else ""
                origin = "英语复合词"
                morpheme_id = p["id"] if p else None

            families.append({
                "id": fid,
                "title": title,
                "meaning": meaning,
                "mnemonic": mnemonic,
                "origin": origin,
                "subType": sub_type,
                "morphemeId": morpheme_id,
                "wordIds": [m["id"] for m in members],
                "count": len(members),
            })

        families.sort(key=lambda x: (-x["count"], x["title"]))

        # Pass 5: Build Morpheme Vault index (full derivatives + partial affix hints tracked separately)
        morph_words = defaultdict(list)
        morph_partial_words = defaultdict(list)
        for item in analyzed:
            if item["track"] == "derivative":
                seen_m = set()
                for seg in item["segments"]:
                    mid = seg["morphemeId"]
                    if mid and not mid.startswith("base:") and mid not in seen_m:
                        seen_m.add(mid)
                        morph_words[mid].append(item["id"])
            elif item["subType"] == "partial_affix":
                seen_m = set()
                for seg in item["segments"]:
                    if seg["type"] in ("prefix", "suffix") and seg["morphemeId"] and seg["morphemeId"] not in seen_m:
                        seen_m.add(seg["morphemeId"])
                        morph_partial_words[seg["morphemeId"]].append(item["id"])

        morphemes_out = []
        for p in self.prefixes:
            wids = morph_words.get(p["id"], [])
            pids = morph_partial_words.get(p["id"], [])
            morphemes_out.append({
                "id": p["id"],
                "type": "prefix",
                "display": p["display"],
                "variants": [v["form"] for v in p["variants"]],
                "meaning": p["meaning"],
                "bridge": p["bridge"],
                "category": p["category"],
                "origin": p["origin"],
                "mnemonic": p["mnemonic"],
                "posEffect": None,
                "wordIds": wids,
                "partialWordIds": pids,
                "count": len(wids) + len(pids),
            })
        for r in self.roots:
            wids = morph_words.get(r["id"], [])
            morphemes_out.append({
                "id": r["id"],
                "type": "root",
                "display": r["display"],
                "variants": r["variants"],
                "meaning": r["meaning"],
                "bridge": r["meaning"],
                "category": r["category"],
                "origin": r["origin"],
                "mnemonic": r["mnemonic"],
                "posEffect": None,
                "wordIds": wids,
                "partialWordIds": [],
                "count": len(wids),
            })
        for s in self.suffixes:
            wids = morph_words.get(s["id"], [])
            pids = morph_partial_words.get(s["id"], [])
            morphemes_out.append({
                "id": s["id"],
                "type": "suffix",
                "display": s["display"],
                "variants": s["variants"],
                "meaning": s["meaning"],
                "bridge": s["bridge"],
                "category": s["category"],
                "origin": "Derivational suffix",
                "mnemonic": s["mnemonic"],
                "posEffect": s["posEffect"],
                "wordIds": wids,
                "partialWordIds": pids,
                "count": len(wids) + len(pids),
            })

        # Pass 6: Detect Confusable Lookalike Words
        by_len = defaultdict(list)
        for item in analyzed:
            c = item["canonical"]
            if len(c) >= 3 and "-" not in c:
                by_len[len(c)].append(item)

        confusable_pairs = []
        seen_pairs = set()
        for item in analyzed:
            a = item["canonical"]
            la = len(a)
            if la < 3 or "-" in a:
                continue
            max_dist = 1 if la <= 5 else 2
            cands = by_len[la - 1] + by_len[la] + by_len[la + 1]
            matches = []
            for other in cands:
                if other["id"] == item["id"]:
                    continue
                b = other["canonical"]
                if a == b:
                    continue
                if a[0] != b[0] and a[-2:] != b[-2:]:
                    continue
                if item["familyId"] and item["familyId"] == other["familyId"]:
                    continue
                d = levenshtein(a, b)
                if d <= max_dist and (d == 1 or (la >= 6 and a[:3] == b[:3])):
                    matches.append((d, other))
            matches.sort(key=lambda x: x[0])
            for d, other in matches[:3]:
                item["confusables"].append(other["id"])
                pair_key = tuple(sorted([item["id"], other["id"]]))
                if item["track"] == "standalone" and other["track"] == "standalone" and pair_key not in seen_pairs:
                    seen_pairs.add(pair_key)
                    confusable_pairs.append({
                        "wordIds": list(pair_key),
                        "distance": d,
                    })

        stats = {
            "total": len(analyzed),
            "derivativeTotal": sum(1 for x in analyzed if x["track"] == "derivative"),
            "standaloneTotal": sum(1 for x in analyzed if x["track"] == "standalone"),
            "rootFamilyWords": sum(1 for x in analyzed if x["subType"] == "root_family"),
            "multiRootWords": sum(1 for x in analyzed if x.get("formationType") == "multi_root"),
            "baseChainWords": sum(1 for x in analyzed if x["subType"] == "base_chain"),
            "compoundWords": sum(1 for x in analyzed if x["subType"] == "compound"),
            "singleRootWords": sum(1 for x in analyzed if x["subType"] == "single_root"),
            "partialAffixWords": sum(1 for x in analyzed if x["subType"] == "partial_affix"),
            "pureStandaloneWords": sum(1 for x in analyzed if x["subType"] == "standalone"),
            "familyCount": len([f for f in families if f["count"] >= 2]),
            "activePrefixes": sum(1 for m in morphemes_out if m["type"] == "prefix" and m["count"] > 0),
            "activeRoots": sum(1 for m in morphemes_out if m["type"] == "root" and m["count"] > 0),
            "activeSuffixes": sum(1 for m in morphemes_out if m["type"] == "suffix" and m["count"] > 0),
            "standaloneConfusablePairs": len(confusable_pairs),
            "duplicates": len(vocab_data.get("duplicates", [])),
        }

        return {
            "meta": {
                "bookName": vocab_data["sourceName"],
                "engineVersion": "3.0.0-pure-code",
                "skippedHeader": vocab_data.get("skippedHeader", False),
                "duplicates": vocab_data.get("duplicates", []),
            },
            "stats": stats,
            "morphemes": morphemes_out,
            "families": families,
            "words": analyzed,
            "standaloneConfusablePairs": confusable_pairs,
        }
