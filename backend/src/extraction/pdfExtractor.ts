import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

import { cleanTextContent, type CleaningStats } from "../processing";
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
  cleaningStats: CleaningStats;
  extractor: string;
}

function resolveWorkerScriptPath(): string {
  const envWorker = process.env.PDF_WORKER_SCRIPT?.trim();
  if (envWorker && existsSync(envWorker)) {
    return path.resolve(envWorker);
  }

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

async function runPdfWorker(workerScript: string, absolutePdfPath: string): Promise<{ stdout: string }> {
  const execOptions = {
    timeout: 30_000,
    maxBuffer: 20 * 1024 * 1024,
    windowsHide: true,
  };

  try {
    return await execFileAsync("python", [workerScript, absolutePdfPath], execOptions);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (process.platform === "win32" && code === "ENOENT") {
      return await execFileAsync("py", ["-3", workerScript, absolutePdfPath], execOptions);
    }
    throw err;
  }
}

export async function extractPdfDocument(
  absolutePdfPath: string,
  fallbackTitle: string,
): Promise<PdfExtractionResult> {
  const workerScript = resolveWorkerScriptPath();

  try {
    const { stdout } = await runPdfWorker(workerScript, absolutePdfPath);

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
    const rawMarkdown = (parsed.markdown ?? "").trim();
    const prefixedMarkdown = rawMarkdown.startsWith("#")
      ? rawMarkdown
      : `# ${title}\n\n${rawMarkdown}`;
    const cleaned = cleanTextContent(prefixedMarkdown, true);
    const finalMarkdown = cleaned.cleanedText;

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
      plainText: finalMarkdown.replace(/^#+\s+/gm, "").trim(),
      sections: splitMarkdownIntoSections(finalMarkdown, title),
      cleaningStats: {
        rawCharCount: cleaned.rawCharCount,
        cleanedCharCount: cleaned.cleanedCharCount,
        reductionPercent: cleaned.reductionPercent,
        removedNoiseLines: cleaned.removedNoiseLines,
        removedDuplicateLines: cleaned.removedDuplicateLines,
        rawLinksCount: 0,
        keptLinksCount: 0,
        filteredLinksCount: 0,
        qualityFlag: cleaned.qualityFlag,
      },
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
      cleaningStats: {
        rawCharCount: fallbackMd.length,
        cleanedCharCount: fallbackMd.length,
        reductionPercent: 0,
        removedNoiseLines: 0,
        removedDuplicateLines: 0,
        rawLinksCount: 0,
        keptLinksCount: 0,
        filteredLinksCount: 0,
        qualityFlag: "low_text",
      },
      extractor: "pdf-raw-only",
    };
  }
}
