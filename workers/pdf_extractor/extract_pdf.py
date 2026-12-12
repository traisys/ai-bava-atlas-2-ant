"""Isolated PyMuPDF extractor CLI for BavaAtlas.
Reads a local PDF path from argv[1] and prints structured JSON to stdout.
"""

import json
import sys


def main() -> int:
    if len(sys.argv) < 2:
        print(json.dumps({"error": "Missing PDF file path argument"}))
        return 1

    pdf_path = sys.argv[1]

    try:
        import fitz  # PyMuPDF
    except ImportError:
        print(
            json.dumps(
                {
                    "error": "PyMuPDF (fitz) is not installed. Install with: pip install pymupdf",
                    "code": "PYMUPDF_MISSING",
                }
            )
        )
        return 2

    try:
        doc = fitz.open(pdf_path)
        metadata = doc.metadata or {}
        pages = []
        for idx, page in enumerate(doc):
            text = (page.get_text("text") or "").strip()
            pages.append({"page": idx + 1, "text": text})
        doc.close()

        title = (metadata.get("title") or "").strip()
        author = (metadata.get("author") or "").strip()
        full_markdown = "\n\n".join(
            f"## Page {p['page']}\n\n{p['text']}" for p in pages if p["text"]
        )

        print(
            json.dumps(
                {
                    "title": title,
                    "author": author,
                    "pageCount": len(pages),
                    "markdown": full_markdown,
                },
                ensure_ascii=False,
            )
        )
        return 0
    except Exception as exc:
        print(json.dumps({"error": str(exc)}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
