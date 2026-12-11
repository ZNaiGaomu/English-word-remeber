"""Pure-Python zero-dependency .xlsx, .csv & .tsv two-column vocabulary reader."""
import csv
import os
import posixpath
import re
import zipfile
import xml.etree.ElementTree as ET
from typing import List, Tuple, Dict, Any

HEADER_HINTS_COL1 = {"word", "words", "english", "vocab", "vocabulary", "单词", "词汇", "英文", "词头", "拼写"}
HEADER_HINTS_COL2 = {"meaning", "definition", "definitions", "translation", "chinese", "释义", "解释", "中文", "翻译", "词义", "意思"}

NS = {
    "s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
}
PKG_REL_NS = {"rel": "http://schemas.openxmlformats.org/package/2006/relationships"}

MAX_XML_UNCOMPRESSED_BYTES = 50 * 1024 * 1024  # 50 MB zip-bomb safety ceiling


def _col_index(cell_ref: str) -> int:
    m = re.match(r"^([A-Za-z]+)", cell_ref or "")
    if not m:
        return -1
    idx = 0
    for ch in m.group(1).upper():
        idx = idx * 26 + (ord(ch) - ord("A") + 1)
    return idx - 1


def _safe_zip_read(z: zipfile.ZipFile, member: str) -> bytes:
    info = z.getinfo(member)
    if info.file_size > MAX_XML_UNCOMPRESSED_BYTES:
        raise ValueError(f"Worksheet member '{member}' exceeds maximum safe uncompressed size (50 MB)")
    return z.read(member)


def _resolve_first_sheet_path(z: zipfile.ZipFile) -> str:
    names = set(z.namelist())
    if "xl/workbook.xml" in names and "xl/_rels/workbook.xml.rels" in names:
        try:
            wb_root = ET.fromstring(_safe_zip_read(z, "xl/workbook.xml"))
            rels_root = ET.fromstring(_safe_zip_read(z, "xl/_rels/workbook.xml.rels"))
            rel_map: Dict[str, str] = {}
            for rel in rels_root.findall("rel:Relationship", PKG_REL_NS):
                rid = rel.attrib.get("Id")
                target = rel.attrib.get("Target")
                if rid and target:
                    rel_map[rid] = target
            sheet_el = wb_root.find(".//s:sheets/s:sheet", NS)
            if sheet_el is not None:
                rid = sheet_el.attrib.get(f"{{{NS['r']}}}id")
                target = rel_map.get(rid or "")
                if target:
                    resolved = target.lstrip("/") if target.startswith("/") else posixpath.normpath(posixpath.join("xl", target))
                    if resolved in names:
                        return resolved
        except ET.ParseError:
            pass

    # Fallback: numeric sort of xl/worksheets/sheetN.xml
    candidates = [n for n in names if re.match(r"^xl/worksheets/sheet\d+\.xml$", n)]
    if not candidates:
        raise ValueError("No worksheet found inside .xlsx file")
    candidates.sort(key=lambda n: int(re.search(r"sheet(\d+)\.xml$", n).group(1)))
    return candidates[0]


def _extract_si_text(el: ET.Element) -> str:
    """Extract text strictly from direct <t> or <r>/<t> runs, ignoring <rPh> phonetic ruby guides."""
    parts: List[str] = []
    for child in el:
        tag = child.tag.rsplit("}", 1)[-1]
        if tag == "t":
            parts.append(child.text or "")
        elif tag == "r":
            for sub in child:
                if sub.tag.rsplit("}", 1)[-1] == "t":
                    parts.append(sub.text or "")
    return "".join(parts)


def _read_xlsx_rows(path: str) -> List[Tuple[str, str]]:
    with zipfile.ZipFile(path, "r") as z:
        shared: List[str] = []
        if "xl/sharedStrings.xml" in z.namelist():
            ss_root = ET.fromstring(_safe_zip_read(z, "xl/sharedStrings.xml"))
            for si in ss_root.findall("s:si", NS):
                shared.append(_extract_si_text(si))

        first_sheet = _resolve_first_sheet_path(z)
        ws_root = ET.fromstring(_safe_zip_read(z, first_sheet))

        rows: List[Tuple[str, str]] = []
        for row_el in ws_root.findall(".//s:sheetData/s:row", NS):
            vals: Dict[int, str] = {}
            next_col = 0
            for c in row_el.findall("s:c", NS):
                ref = c.attrib.get("r", "")
                col = _col_index(ref) if ref else next_col
                next_col = col + 1
                if col not in (0, 1):
                    continue
                ctype = c.attrib.get("t")
                val = ""
                if ctype == "s":
                    v_el = c.find("s:v", NS)
                    if v_el is not None and v_el.text is not None:
                        idx_s = int(v_el.text)
                        if 0 <= idx_s < len(shared):
                            val = shared[idx_s]
                elif ctype == "inlineStr":
                    is_el = c.find("s:is", NS)
                    val = _extract_si_text(is_el) if is_el is not None else _extract_si_text(c)
                else:
                    v_el = c.find("s:v", NS)
                    if v_el is not None and v_el.text is not None:
                        val = v_el.text
                vals[col] = val.strip()
            w = vals.get(0, "").strip()
            d = vals.get(1, "").strip()
            if w or d:
                rows.append((w, d))
        return rows


def _read_delimited_rows(path: str, ext: str) -> List[Tuple[str, str]]:
    for enc in ("utf-8-sig", "utf-8", "gb18030"):
        try:
            with open(path, "r", encoding=enc, newline="") as f:
                sample = f.read(4096)
                f.seek(0)
                if ext == ".tsv":
                    delimiter = "\t"
                elif ext == ".txt":
                    delimiter = "\t" if sample.count("\t") >= sample.count(",") else ","
                else:
                    delimiter = ","
                reader = csv.reader(f, delimiter=delimiter)
                rows = []
                for r in reader:
                    if len(r) >= 2:
                        w, d = r[0].strip(), r[1].strip()
                        if w or d:
                            rows.append((w, d))
                    elif len(r) == 1 and r[0].strip():
                        rows.append((r[0].strip(), ""))
                return rows
        except UnicodeDecodeError:
            continue
    raise ValueError(f"Unable to decode delimited file: {path}")


def read_vocab_file(path: str) -> Dict[str, Any]:
    """Read two-column .xlsx, .csv, .tsv or .txt file, auto-detect header, track duplicates."""
    ext = os.path.splitext(path)[1].lower()
    if ext == ".xlsx":
        raw_rows = _read_xlsx_rows(path)
    elif ext in (".csv", ".tsv", ".txt"):
        raw_rows = _read_delimited_rows(path, ext)
    else:
        raise ValueError(f"Unsupported file type: {ext} (expected .xlsx, .csv, .tsv, or .txt)")

    skipped_header = False
    if raw_rows:
        c0 = raw_rows[0][0].strip().lower()
        c1 = raw_rows[0][1].strip().lower()
        if c0 in HEADER_HINTS_COL1 or c1 in HEADER_HINTS_COL2:
            raw_rows = raw_rows[1:]
            skipped_header = True

    entries = []
    seen_words: Dict[str, int] = {}
    duplicates = []
    for idx, (word, definition) in enumerate(raw_rows, 1):
        word = re.sub(r"\s+", " ", word).strip()
        definition = re.sub(r"[\r\n]+", " ", definition).strip()
        if not word:
            continue
        key = word.lower()
        is_dup = key in seen_words
        if is_dup:
            duplicates.append({"word": word, "firstRow": seen_words[key], "dupRow": idx})
        else:
            seen_words[key] = idx
        entries.append({
            "row": idx,
            "word": word,
            "definition": definition,
            "isDuplicate": is_dup,
        })

    return {
        "sourceName": os.path.splitext(os.path.basename(path))[0],
        "skippedHeader": skipped_header,
        "totalRows": len(entries),
        "duplicates": duplicates,
        "entries": entries,
    }
