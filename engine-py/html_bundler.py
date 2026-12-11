"""
RootCraft Standalone Offline HTML Bundler.
Injects analyzed book JSON directly into the compiled single-file HTML template
so the output .html works 100% offline with zero external dependencies.
"""
import html as html_lib
import json
import os
import re
from typing import Any, Dict


DEFAULT_TEMPLATE = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "web", "dist-single", "index.html")
)


def _escape_inline_json(data: Any) -> str:
    payload = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    return (
        payload.replace("</", "<\\/")
        .replace("<!--", "<\\!--")
        .replace("\u2028", "\\u2028")
        .replace("\u2029", "\\u2029")
    )


def bundle_standalone_html(
    analysis: Dict[str, Any],
    output_html_path: str,
    template_path: str = DEFAULT_TEMPLATE,
) -> str:
    if not os.path.exists(template_path):
        raise FileNotFoundError(
            f"Single-file HTML template not found at {template_path}. "
            "Run `npm run build:single` inside `web/` first."
        )

    with open(template_path, "r", encoding="utf-8") as f:
        html = f.read()

    payload = _escape_inline_json(analysis)
    book_title = str(analysis.get("meta", {}).get("bookName") or "词源工坊 · RootCraft")
    inject_tag = f'<script id="rootcraft-preload">window.__ROOTCRAFT_PRELOADED__={payload};</script>'
    safe_title = html_lib.escape(f"{book_title} · 词源工坊 RootCraft")

    # Strictly isolate head prefix BEFORE the inline <script type="module"> bundle so
    # regexes can NEVER match or corrupt JavaScript source code inside the app bundle.
    mod_match = re.search(r"<script\b[^>]*\btype=[\"']module[\"']", html, flags=re.I)
    if mod_match:
        prefix, rest = html[:mod_match.start()], html[mod_match.start():]
    else:
        prefix, rest = html, ""

    prefix = re.sub(
        r'<script\s+id=["\']rootcraft-preload["\'][^>]*>.*?</script>',
        "",
        prefix,
        flags=re.S | re.I,
    )

    marker = "<!--__ROOTCRAFT_PRELOAD__-->"
    if marker in prefix:
        prefix = prefix.replace(marker, inject_tag, 1)
    elif "</head>" in prefix:
        prefix = prefix.replace("</head>", inject_tag + "\n</head>", 1)
    else:
        prefix = prefix + "\n" + inject_tag + "\n"

    prefix = re.sub(
        r"<title>.*?</title>",
        lambda _m: f"<title>{safe_title}</title>",
        prefix,
        count=1,
        flags=re.S | re.I,
    )

    out_html = prefix + rest
    os.makedirs(os.path.dirname(os.path.abspath(output_html_path)), exist_ok=True)
    with open(output_html_path, "w", encoding="utf-8") as f:
        f.write(out_html)
    return os.path.abspath(output_html_path)
