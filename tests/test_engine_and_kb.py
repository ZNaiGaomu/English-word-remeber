import io
import json
import os
import sys
import tempfile
import unittest
import zipfile

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, os.path.join(ROOT_DIR, "engine-py"))

from analyzer import MorphologicalAnalyzer  # noqa: E402
from excel_io import read_vocab_file  # noqa: E402
from html_bundler import bundle_standalone_html  # noqa: E402


class TestKnowledgeBaseIntegrity(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        data_dir = os.path.join(ROOT_DIR, "data")
        with open(os.path.join(data_dir, "prefixes.json"), encoding="utf-8") as f:
            cls.prefixes = json.load(f)
        with open(os.path.join(data_dir, "roots.json"), encoding="utf-8") as f:
            cls.roots = json.load(f)
        with open(os.path.join(data_dir, "suffixes.json"), encoding="utf-8") as f:
            cls.suffixes = json.load(f)
        with open(os.path.join(data_dir, "anti_false_positive.json"), encoding="utf-8") as f:
            cls.guardrails = json.load(f)
        with open(os.path.join(data_dir, "phonemes.json"), encoding="utf-8") as f:
            cls.phonemes = json.load(f)
        with open(os.path.join(data_dir, "ipa_dict.json"), encoding="utf-8") as f:
            cls.ipa_dict = json.load(f)

    def test_unique_ids(self):
        for name, items in [("prefixes", self.prefixes), ("roots", self.roots), ("suffixes", self.suffixes)]:
            ids = [x["id"] for x in items]
            self.assertEqual(len(ids), len(set(ids)), f"Duplicate IDs in {name}.json")

    def test_no_internal_placeholder_in_display(self):
        for r in self.roots:
            self.assertNotRegex(r["display"], r"_\d+", f"Internal ID suffix leaked into display: {r['id']} -> {r['display']}")
        pel2 = next(r for r in self.roots if r["id"] == "root:pel_2")
        self.assertNotIn("clud", pel2["display"])
        vent2 = next(r for r in self.roots if r["id"] == "root:vent_2")
        self.assertEqual(vent2["display"], "vapor / evapor")

    def test_no_dead_root_exclusions(self):
        rids = {r["id"] for r in self.roots}
        dead = [k for k in self.guardrails.get("root_exclusions", {}) if k not in rids]
        self.assertEqual(dead, [], f"Dead root_exclusions keys found: {dead}")

    def test_phonemes_and_ipa_dict_integrity(self):
        self.assertEqual(len(self.phonemes), 44)
        ids = [p["id"] for p in self.phonemes]
        syms = [p["symbol"] for p in self.phonemes]
        self.assertEqual(len(ids), len(set(ids)), "Duplicate phoneme IDs")
        self.assertEqual(len(syms), len(set(syms)), "Duplicate phoneme symbols")

        ordered_syms = sorted(syms, key=len, reverse=True)
        for word, ipa in self.ipa_dict.items():
            self.assertTrue(ipa, f"Empty IPA for {word}")
            i = 0
            while i < len(ipa):
                ch = ipa[i]
                if ch in ("ˈ", "ˌ", ".", " ", "-"):
                    i += 1
                    continue
                matched = False
                for sym in ordered_syms:
                    if ipa.startswith(sym, i):
                        i += len(sym)
                        matched = True
                        break
                self.assertTrue(matched, f"Unknown IPA token in {word}: /{ipa}/ at pos {i} ({repr(ipa[i:])})")


class TestMorphologicalAnalyzer(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.analyzer = MorphologicalAnalyzer()

    def _analyze_list(self, pairs):
        vocab = {
            "sourceName": "unit_test",
            "skippedHeader": False,
            "duplicates": [],
            "entries": [
                {"row": i + 1, "word": w, "definition": d, "isDuplicate": False}
                for i, (w, d) in enumerate(pairs)
            ],
        }
        res = self.analyzer.analyze_book(vocab)
        return {w["canonical"]: w for w in res["words"]}, res

    def test_high_impact_accuracy_regressions(self):
        wmap, _ = self._analyze_list([
            ("indebted", "adj. 负债的；感激的"),
            ("paradise", "n. 天堂"),
            ("dispatch", "v. 派遣；发送"),
            ("eminent", "adj. 杰出的；显著的"),
            ("prominent", "adj. 突出的；著名的"),
            ("eradicate", "v. 根除；消灭"),
            ("average", "n. 平均数 adj. 平均的"),
            ("transistor", "n. 晶体管"),
            ("stance", "n. 立场；态度"),
            ("stable", "adj. 稳定的"),
            ("secondary", "adj. 次要的；中学的"),
            ("supplementary", "adj. 补充性的"),
            ("suitable", "adj. 合适的"),
            ("executive", "n. 经理 adj. 执行的"),
            ("encounter", "v. 遭遇；遇到"),
            ("amend", "v. 修正；修订"),
            ("blackmail", "n. 勒索 v. 敲诈"),
            ("evaporate", "v. 蒸发"),
        ])

        self.assertEqual(wmap["indebted"]["segments"][0]["morphemeId"], "pre:in_dir")
        self.assertEqual(wmap["eminent"]["familyId"], "root:min_jut")
        self.assertEqual(wmap["prominent"]["familyId"], "root:min_jut")
        self.assertEqual(wmap["eradicate"]["familyId"], "root:radic")
        self.assertEqual(wmap["amend"]["familyId"], "root:pend_2")
        self.assertEqual(wmap["secondary"]["segments"][-1]["morphemeId"], "suf:ary_adj")
        self.assertEqual(wmap["supplementary"]["segments"][-1]["morphemeId"], "suf:ary_adj")
        self.assertEqual(wmap["suitable"]["familyId"], "base:suit")
        self.assertIn("执行", wmap["executive"]["formula"])
        self.assertIn("对抗", wmap["encounter"]["formula"])
        self.assertEqual(wmap["evaporate"]["familyId"], "root:vent_2")

        for standalone_word in ("paradise", "dispatch", "average", "transistor", "stance", "stable", "blackmail"):
            self.assertEqual(wmap[standalone_word]["track"], "standalone", f"{standalone_word} should be standalone")
        for w in wmap.values():
            self.assertTrue(w.get("ipa"), f"Missing IPA for {w['canonical']}")

    def test_deterministic_word_ids_survive_row_insertion(self):
        _, res1 = self._analyze_list([("respect", "v. 尊重"), ("complement", "n. 补充"), ("complement", "v. 补足")])
        _, res2 = self._analyze_list([("extra", "adj. 额外的"), ("respect", "v. 尊重"), ("complement", "n. 补充"), ("complement", "v. 补足")])
        ids1 = [w["id"] for w in res1["words"]]
        ids2 = [w["id"] for w in res2["words"]]
        self.assertEqual(ids1, ["w:respect", "w:complement", "w:complement#2"])
        self.assertEqual(ids2[1:], ids1)

    def test_v3_five_tier_formation_and_no_pos_graceful_fallback(self):
        wmap, res = self._analyze_list([
            ("anniversary", "n. 周年纪念日"),
            ("verdict", "n. 裁决；结论"),
            ("participate", "v. 参与"),
            ("remind", "v. 提醒"),
            ("allowance", "n. 津贴；补贴"),
            ("irritable", "易怒的"),  # intentionally NO POS tag
            ("vegetation", "植被"),   # intentionally NO POS tag
            ("bald", "adj. 光秃的"),
            ("automate", "v. 使自动化"),
            ("warrant", "n. 授权令"),
            ("predator", "n. 捕食者"),
        ])
        self.assertEqual(res["meta"]["engineVersion"], "3.0.0-pure-code")
        self.assertEqual(wmap["anniversary"]["formationType"], "multi_root")
        self.assertEqual(wmap["verdict"]["formationType"], "multi_root")
        self.assertEqual(wmap["participate"]["formationType"], "multi_root")
        self.assertEqual(wmap["remind"]["formationType"], "affix_word")
        self.assertEqual(wmap["remind"]["familyId"], "base:mind")
        self.assertEqual(wmap["allowance"]["formationType"], "affix_word")
        self.assertEqual(wmap["allowance"]["familyId"], "base:allow")
        self.assertEqual(wmap["irritable"]["subType"], "partial_affix")
        self.assertEqual(wmap["irritable"]["segments"][-1]["morphemeId"], "suf:able")
        self.assertEqual(wmap["vegetation"]["subType"], "partial_affix")
        self.assertEqual(wmap["vegetation"]["segments"][-1]["morphemeId"], "suf:tion")
        self.assertEqual(wmap["bald"]["formationType"], "pure_standalone")
        # Guard false positives
        self.assertNotEqual(wmap["automate"]["familyId"], "base:mate")
        self.assertNotEqual(wmap["warrant"]["familyId"], "base:war")
        self.assertEqual(wmap["predator"]["formationType"], "pure_standalone")
        st = res["stats"]
        self.assertEqual(st["derivativeTotal"] + st["standaloneTotal"], st["total"])
        self.assertEqual(st["partialAffixWords"] + st["pureStandaloneWords"], st["standaloneTotal"])

    def test_v31_recovered_high_value_words_and_distress_coalescence(self):
        wmap, _ = self._analyze_list([
            ("imprison", "v. 监禁"),
            ("ascertain", "v. 查明"),
            ("expertise", "n. 专长"),
            ("muttering", "n. 喃喃自语"),
            ("pesticide", "n. 杀虫剂"),
            ("metropolitan", "adj. 大都市的"),
            ("merchandise", "n. 商品"),
            ("scenario", "n. 设想；场景"),
            ("enterprise", "n. 企业"),
            ("catastrophe", "n. 灾难"),
            ("appetite", "n. 胃口"),
            ("exquisite", "adj. 精致的"),
            ("distress", "n. 痛苦；困境"),
        ])
        self.assertEqual(wmap["imprison"]["familyId"], "base:prison")
        self.assertEqual(wmap["ascertain"]["familyId"], "root:cert")
        self.assertEqual(wmap["expertise"]["familyId"], "base:expert")
        self.assertEqual(wmap["muttering"]["familyId"], "base:mutter")
        self.assertEqual(wmap["pesticide"]["familyId"], "root:cis")
        self.assertEqual(wmap["metropolitan"]["familyId"], "root:pol")
        self.assertEqual(wmap["merchandise"]["familyId"], "root:merc")
        self.assertEqual(wmap["scenario"]["familyId"], "root:scen")
        self.assertEqual(wmap["enterprise"]["familyId"], "root:pris")
        self.assertEqual(wmap["catastrophe"]["subType"], "partial_affix")
        self.assertEqual(wmap["appetite"]["familyId"], "root:pet")
        self.assertEqual(wmap["exquisite"]["familyId"], "root:quer")
        self.assertEqual(wmap["distress"]["segments"][1]["text"], "(s)tress")


class TestExcelIoAndBundler(unittest.TestCase):
    def test_xlsx_without_r_attr_and_custom_first_sheet(self):
        with tempfile.TemporaryDirectory() as td:
            xlsx_path = os.path.join(td, "custom.xlsx")
            with zipfile.ZipFile(xlsx_path, "w") as z:
                z.writestr(
                    "xl/workbook.xml",
                    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
                    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
                    '<sheets><sheet name="First" sheetId="2" r:id="rId2"/>'
                    '<sheet name="Second" sheetId="1" r:id="rId1"/></sheets></workbook>',
                )
                z.writestr(
                    "xl/_rels/workbook.xml.rels",
                    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                    '<Relationship Id="rId1" Target="worksheets/sheet1.xml"/>'
                    '<Relationship Id="rId2" Target="worksheets/sheet2.xml"/>'
                    "</Relationships>",
                )
                z.writestr(
                    "xl/worksheets/sheet1.xml",
                    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
                    '<sheetData><row><c t="inlineStr"><is><t>wrong</t></is></c>'
                    '<c t="inlineStr"><is><t>错误表</t></is></c></row></sheetData></worksheet>',
                )
                z.writestr(
                    "xl/worksheets/sheet2.xml",
                    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
                    '<sheetData><row><c t="inlineStr"><is><t>Word</t></is></c>'
                    '<c t="inlineStr"><is><t>Meaning</t></is></c></row>'
                    '<row><c t="inlineStr"><is><t>inspect</t></is></c>'
                    '<c t="inlineStr"><is><t>v. 检查</t></is></c></row></sheetData></worksheet>',
                )
            vocab = read_vocab_file(xlsx_path)
            self.assertTrue(vocab["skippedHeader"])
            self.assertEqual(len(vocab["entries"]), 1)
            self.assertEqual(vocab["entries"][0]["word"], "inspect")
            self.assertEqual(vocab["entries"][0]["definition"], "v. 检查")

    def test_tsv_and_gb18030_csv(self):
        with tempfile.TemporaryDirectory() as td:
            tsv_path = os.path.join(td, "sample.tsv")
            with open(tsv_path, "w", encoding="utf-8") as f:
                f.write("单词\t释义\nrespect\tv. 尊重；敬重\n")
            v_tsv = read_vocab_file(tsv_path)
            self.assertTrue(v_tsv["skippedHeader"])
            self.assertEqual(v_tsv["entries"][0]["word"], "respect")
            self.assertEqual(v_tsv["entries"][0]["definition"], "v. 尊重；敬重")

            csv_path = os.path.join(td, "gbk.csv")
            with open(csv_path, "wb") as f:
                f.write("单词,释义\r\nexport,\"v. 出口，输出\"\r\n".encode("gb18030"))
            v_csv = read_vocab_file(csv_path)
            self.assertEqual(v_csv["entries"][0]["word"], "export")
            self.assertEqual(v_csv["entries"][0]["definition"], "v. 出口，输出")

    def test_html_bundler_escapes_xss_and_preserves_app_script(self):
        with tempfile.TemporaryDirectory() as td:
            tpl = os.path.join(td, "tpl.html")
            out = os.path.join(td, "out.html")
            with open(tpl, "w", encoding="utf-8") as f:
                f.write(
                    '<!doctype html><html><head><title>Old</title><!--__ROOTCRAFT_PRELOAD__-->'
                    '<script type="module">console.log(window.__ROOTCRAFT_PRELOADED__);</script>'
                    '</head><body><div id="root"></div></body></html>'
                )
            analysis = {
                "meta": {"bookName": "</title><script>alert(1)</script> \\1 $&"},
                "words": [{"word": "test", "definition": "</script><!--bad-->"}],
            }
            bundle_standalone_html(analysis, out, template_path=tpl)
            with open(out, encoding="utf-8") as f:
                content = f.read()
            self.assertNotIn("<script>alert(1)</script>", content)
            self.assertIn("&lt;/title&gt;&lt;script&gt;alert(1)&lt;/script&gt; \\1 $&amp;", content)
            self.assertIn("<\\/script><\\!--bad-->", content)
            self.assertIn('id="rootcraft-preload"', content)
            self.assertIn("console.log(window.__ROOTCRAFT_PRELOADED__);", content)

            # Re-bundling should replace only #rootcraft-preload and keep app script intact
            out2 = os.path.join(td, "out2.html")
            bundle_standalone_html({"meta": {"bookName": "Second"}, "words": []}, out2, template_path=out)
            with open(out2, encoding="utf-8") as f:
                content2 = f.read()
            self.assertEqual(content2.count('id="rootcraft-preload"'), 1)
            self.assertIn("console.log(window.__ROOTCRAFT_PRELOADED__);", content2)

    def test_xlsx_ignores_rph_phonetic_ruby_annotations(self):
        with tempfile.TemporaryDirectory() as td:
            xlsx_path = os.path.join(td, "ruby.xlsx")
            with zipfile.ZipFile(xlsx_path, "w") as z:
                z.writestr(
                    "xl/sharedStrings.xml",
                    '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
                    '<si><t>respect</t></si>'
                    '<si><t>尊重</t><rPh sb="0" eb="2"><t>zunzhong</t></rPh></si>'
                    "</sst>",
                )
                z.writestr(
                    "xl/worksheets/sheet1.xml",
                    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
                    '<sheetData><row><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row></sheetData>'
                    "</worksheet>",
                )
            vocab = read_vocab_file(xlsx_path)
            self.assertEqual(vocab["entries"][0]["word"], "respect")
            self.assertEqual(vocab["entries"][0]["definition"], "尊重")

    def test_compiled_single_file_shell_has_exact_one_closing_script_tag(self):
        shell = os.path.join(ROOT_DIR, "web", "dist-single", "index.html")
        if os.path.exists(shell):
            with open(shell, encoding="utf-8") as f:
                txt = f.read()
            self.assertEqual(txt.lower().count("</script>"), 1, "Single-file shell must not embed literal </script> inside JS bundle")
            self.assertIn("<!--__ROOTCRAFT_PRELOAD__-->", txt)


if __name__ == "__main__":
    unittest.main()
