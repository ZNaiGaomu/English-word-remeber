#!/usr/bin/env python3
"""
RootCraft (词源工坊) — Pure-Code Automated English Derivative Word Analyzer & HTML Builder.
Zero AI / 100% Deterministic Script Pipeline.

Usage:
  python rootcraft.py build <input.xlsx|input.csv> [-o output.html] [--json analysis.json] [--export-excel split.xlsx]
  python rootcraft.py audit <input.xlsx|input.csv>
"""
import argparse
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from excel_io import read_vocab_file
from analyzer import MorphologicalAnalyzer
from html_bundler import bundle_standalone_html


def export_split_excel(analysis: dict, out_xlsx: str) -> None:
    """Export analyzed results into a structured 3-sheet Excel workbook."""
    import xlsxwriter

    wb = xlsxwriter.Workbook(out_xlsx, {"strings_to_formulas": False, "strings_to_urls": False})
    hdr = wb.add_format({"bold": True, "bg_color": "#F5F2EB", "border": 1})
    cell = wb.add_format({"border": 1, "valign": "vcenter"})
    wmap = {w["id"]: w for w in analysis["words"]}

    # Sheet 1: 派生词分组表
    ws1 = wb.add_worksheet("派生词分组")
    headers1 = ["词族", "词族类型", "构词构成", "单词", "释义", "词素拆解公式", "词义演进桥梁"]
    for c, h in enumerate(headers1):
        ws1.write_string(0, c, h, hdr)
    sub_label = {
        "root_family": "核心词根族",
        "base_chain": "词基派生链",
        "compound": "透明合成词",
        "single_root": "单根精拆",
    }
    formation_label = {
        "full_root": "完全词根派生",
        "multi_root": "双词根组合",
        "affix_word": "词缀 + 单词",
        "compound": "双词复合",
        "partial_affix": "含词缀提示",
        "pure_standalone": "原生独立词",
    }
    row = 1
    for f in analysis["families"]:
        for wid in f["wordIds"]:
            w = wmap[wid]
            ws1.write_string(row, 0, f"{f['title']}（{f['meaning']}）", cell)
            ws1.write_string(row, 1, sub_label.get(w["subType"], w["subType"]), cell)
            ws1.write_string(row, 2, formation_label.get(w.get("formationType", ""), ""), cell)
            ws1.write_string(row, 3, w["word"], cell)
            ws1.write_string(row, 4, w["definition"], cell)
            ws1.write_string(row, 5, w["formula"], cell)
            ws1.write_string(row, 6, w["bridge"], cell)
            row += 1
    ws1.set_column(0, 0, 28)
    ws1.set_column(1, 1, 14)
    ws1.set_column(2, 2, 14)
    ws1.set_column(3, 3, 18)
    ws1.set_column(4, 4, 42)
    ws1.set_column(5, 5, 36)
    ws1.set_column(6, 6, 52)

    # Sheet 2: 其他独立词表（含局部词缀提示）
    ws2 = wb.add_worksheet("其他独立词")
    for c, h in enumerate(["构词层级", "单词", "释义", "词缀特征公式", "词缀助记提示", "易混形近词"]):
        ws2.write_string(0, c, h, hdr)
    row = 1
    for w in analysis["words"]:
        if w["track"] == "standalone":
            confs = ", ".join(wmap[cid]["word"] for cid in w.get("confusables", []) if cid in wmap)
            ws2.write_string(row, 0, formation_label.get(w.get("formationType", "pure_standalone"), "原生独立词"), cell)
            ws2.write_string(row, 1, w["word"], cell)
            ws2.write_string(row, 2, w["definition"], cell)
            ws2.write_string(row, 3, w.get("formula", ""), cell)
            ws2.write_string(row, 4, w.get("bridge", ""), cell)
            ws2.write_string(row, 5, confs, cell)
            row += 1
    ws2.set_column(0, 0, 14)
    ws2.set_column(1, 1, 20)
    ws2.set_column(2, 2, 46)
    ws2.set_column(3, 3, 30)
    ws2.set_column(4, 4, 46)
    ws2.set_column(5, 5, 24)

    # Sheet 3: 词素专学库
    ws3 = wb.add_worksheet("词素专学库")
    for c, h in enumerate(["类型", "词素及变体", "核心含义", "本词书词数", "助记说明", "本词书关联词"]):
        ws3.write_string(0, c, h, hdr)
    tlabel = {"prefix": "前缀", "root": "词根", "suffix": "后缀"}
    row = 1
    for m in sorted(analysis["morphemes"], key=lambda x: (-x["count"], x["type"], x["display"])):
        if m["count"] == 0:
            continue
        all_ids = list(m["wordIds"]) + list(m.get("partialWordIds", []))
        related = ", ".join(wmap[wid]["word"] for wid in all_ids[:15] if wid in wmap)
        ws3.write_string(row, 0, tlabel.get(m["type"], m["type"]), cell)
        ws3.write_string(row, 1, m["display"], cell)
        ws3.write_string(row, 2, m["meaning"], cell)
        ws3.write_number(row, 3, m["count"], cell)
        ws3.write_string(row, 4, m["mnemonic"], cell)
        ws3.write_string(row, 5, related, cell)
        row += 1
    ws3.set_column(0, 0, 10)
    ws3.set_column(1, 1, 28)
    ws3.set_column(2, 2, 24)
    ws3.set_column(3, 3, 12)
    ws3.set_column(4, 4, 48)
    ws3.set_column(5, 5, 48)

    wb.close()


def cmd_build(args):
    t0 = time.time()
    print(f"[RootCraft] Reading vocabulary file: {args.input}")
    vocab = read_vocab_file(args.input)
    print(f"[RootCraft] Loaded {vocab['totalRows']} rows (skipped_header={vocab['skippedHeader']}, duplicates={len(vocab['duplicates'])})")

    analyzer = MorphologicalAnalyzer()
    analysis = analyzer.analyze_book(vocab)
    st = analysis["stats"]
    print(
        f"[RootCraft] Pure-code analysis finished in {time.time() - t0:.2f}s:\n"
        f"  - Total words: {st['total']}\n"
        f"  - Derivative track: {st['derivativeTotal']} "
        f"(root_family={st['rootFamilyWords']}, multi_root={st.get('multiRootWords', 0)}, base_chain={st['baseChainWords']}, "
        f"compound={st['compoundWords']}, single_root={st['singleRootWords']})\n"
        f"  - Standalone track: {st['standaloneTotal']} "
        f"(partial_affix={st.get('partialAffixWords', 0)}, pure_standalone={st.get('pureStandaloneWords', 0)}, "
        f"confusable pairs={st['standaloneConfusablePairs']})\n"
        f"  - Active morphemes: {st['activePrefixes']} prefixes, {st['activeRoots']} roots, {st['activeSuffixes']} suffixes"
    )

    if args.json:
        os.makedirs(os.path.dirname(os.path.abspath(args.json)), exist_ok=True)
        with open(args.json, "w", encoding="utf-8") as f:
            json.dump(analysis, f, ensure_ascii=False, indent=2)
        print(f"[RootCraft] Wrote JSON analysis -> {os.path.abspath(args.json)}")

    if args.export_excel:
        os.makedirs(os.path.dirname(os.path.abspath(args.export_excel)), exist_ok=True)
        export_split_excel(analysis, args.export_excel)
        print(f"[RootCraft] Wrote structured Excel -> {os.path.abspath(args.export_excel)}")

    out_html = args.output
    if not out_html:
        base_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "output"))
        out_html = os.path.join(base_dir, f"{vocab['sourceName']}_词源工坊.html")

    if not args.no_html:
        bundled = bundle_standalone_html(analysis, out_html, template_path=args.template)
        size_kb = os.path.getsize(bundled) / 1024
        print(f"[RootCraft] Generated standalone offline HTML -> {bundled} ({size_kb:.1f} KB)")


def cmd_audit(args):
    vocab = read_vocab_file(args.input)
    analysis = MorphologicalAnalyzer().analyze_book(vocab)
    print(json.dumps(analysis["stats"], ensure_ascii=False, indent=2))


def main():
    parser = argparse.ArgumentParser(description="RootCraft 词源工坊 — Pure-Code Derivative Word Analyzer")
    sub = parser.add_subparsers(dest="command", required=True)

    p_build = sub.add_parser("build", help="Analyze a two-column Excel/CSV and build standalone HTML")
    p_build.add_argument("input", help="Path to two-column .xlsx or .csv file")
    p_build.add_argument("-o", "--output", help="Output standalone .html file path")
    p_build.add_argument("--json", help="Optional path to save analyzed JSON")
    p_build.add_argument("--export-excel", help="Optional path to export split multi-sheet .xlsx")
    p_build.add_argument("--no-html", action="store_true", help="Skip HTML bundling (JSON/Excel only)")
    p_build.add_argument(
        "--template",
        default=os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "web", "dist-single", "index.html")),
        help="Path to compiled single-file HTML template",
    )
    p_build.set_defaults(func=cmd_build)

    p_audit = sub.add_parser("audit", help="Print pure-code analysis statistics for an Excel/CSV")
    p_audit.add_argument("input", help="Path to two-column .xlsx or .csv file")
    p_audit.set_defaults(func=cmd_audit)

    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
