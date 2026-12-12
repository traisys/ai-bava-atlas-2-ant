import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

import type { DocumentSection } from "../storage/fileStore";
import { splitMarkdownIntoSections } from "./sectionSplitter";

const execFileAsync = promisify(execFile);

export interface PdfExtractionResult {
  title: string;
  authors: string[];
  pageCount: number;
  markdown: string;
  plainText: string;
  sections: DocumentSection[];
  extractor: string;
}

function resolveWorkerScriptPath(): string {
  const candidates = [
    path.resolve(__dirname, "../../../workers/pdf_extractor/extract_pdf.py"),
    path.resolve(__dirname, "../../../../workers/pdf_extractor/extract_pdf.py"),
    path.resolve(process.cwd(), "workers/pdf_extractor/extract_pdf.py"),
    path.resolve(process.cwd(), "../workers/pdf_extractor/extract_pdf.py"),
  ];

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  return candidates[0];
}

export async function extractPdfDocument(
  absolutePdfPath: string,
  fallbackTitle: string,
): Promise<PdfExtractionResult> {
  const workerScript = resolveWorkerScriptPath();

  try {
    const { stdout } = await execFileAsync("python", [workerScript, absolutePdfPath], {
      timeout: 30_000,
      maxBuffer: 20 * 1024 * 1024,
      windowsHide: true,
    });

    const parsed = JSON.parse(stdout) as {
      title?: string;
      author?: string;
      pageCount?: number;
      markdown?: string;
      error?: string;
    };

    if (parsed.error) {
      throw new Error(parsed.error);
    }

    const title = parsed.title?.trim() || fallbackTitle;
    const markdown = (parsed.markdown ?? "").trim();
    const finalMarkdown = markdown.startsWith("#")
      ? markdown
      : `# ${title}\n\n${markdown}`;

    const authors = parsed.author
      ? parsed.author
          .split(/,|;/)
          .map((item) => item.trim())
          .filter(Boolean)
      : [];

    return {
      title,
      authors,
      pageCount: parsed.pageCount ?? 0,
      markdown: finalMarkdown,
      plainText: markdown.replace(/^#+\s+/gm, "").trim(),
      sections: splitMarkdownIntoSections(finalMarkdown, title),
      extractor: "pymupdf",
    };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "PDF extraction failed";
    const fallbackMd = `# ${fallbackTitle}\n\n> PDF original saved safely. Text extraction unavailable: ${message}`;
    return {
      title: fallbackTitle,
      authors: [],
      pageCount: 0,
      markdown: fallbackMd,
      plainText: "",
      sections: splitMarkdownIntoSections(fallbackMd, fallbackTitle),
      extractor: "pdf-raw-only",
    };
  }
}
