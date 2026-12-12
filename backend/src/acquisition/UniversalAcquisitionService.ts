import path from "node:path";

import { appConfig } from "../config/env";
import {
  extractHtmlDocument,
  type ExtractedPageLink,
} from "../extraction/htmlExtractor";
import { extractPdfDocument } from "../extraction/pdfExtractor";
import {
  detectContentKind,
  markdownToCleanText,
  type CleaningStats,
  type ContentKind,
} from "../processing";
import { resolveSafePath } from "../security/pathSafety";
import { safeFetch, validateSafeUrl } from "../security/ssrfGuard";
import { BrowserService } from "../services/BrowserService";
import type {
  ArtifactRecord,
  BavaDatabase,
  DocumentRecord,
} from "../storage/database";
import type { DocumentSection, FileStore } from "../storage/fileStore";

export type AcquireMode = "auto" | "http" | "browser";

export interface AcquireUrlInput {
  url: string;
  mode?: AcquireMode;
  sourceModule?: string;
}

export interface AcquireUrlOutput {
  taskId: string;
  document: DocumentRecord;
  artifact: ArtifactRecord;
  contentKind: ContentKind;
  fetcher: "http" | "browser";
  extractor: string;
  deduplicated: boolean;
  durationMs: number;
  cleanText: string;
  markdown: string;
  sections: DocumentSection[];
  links: ExtractedPageLink[];
  cleaningStats: CleaningStats;
}

function isPdfResponse(url: string, contentType: string, buffer: Buffer): boolean {
  if (contentType.toLowerCase().includes("application/pdf")) {
    return true;
  }
  if (url.toLowerCase().split("?")[0].endsWith(".pdf")) {
    return true;
  }
  return buffer.subarray(0, 5).toString("ascii") === "%PDF-";
}

function needsBrowserFallback(plainText: string, html: string): boolean {
  if (plainText.length < 220) {
    return true;
  }
  const lower = html.toLowerCase();
  if (
    plainText.length < 500 &&
    (lower.includes("enable javascript") ||
      lower.includes("__next_data__") ||
      lower.includes("id=\"root\"") ||
      lower.includes("id=\"app\""))
  ) {
    return true;
  }
  return false;
}

export class UniversalAcquisitionService {
  public constructor(
    private readonly db: BavaDatabase,
    private readonly fileStore: FileStore,
    private readonly browserService: BrowserService = new BrowserService(),
  ) {}

  public async acquireUrl(input: AcquireUrlInput): Promise<AcquireUrlOutput> {
    const startedAt = Date.now();
    const mode: AcquireMode = input.mode ?? "auto";
    const sourceModule = input.sourceModule ?? "universal";

    // Validate URL immediately before creating a task
    await validateSafeUrl(input.url);

    const task = this.db.createTask({
      module: sourceModule,
      type: "acquire_url",
      query: input.url,
      params: { mode },
      status: "running",
    });

    try {
      let fetcher: "http" | "browser" = mode === "browser" ? "browser" : "http";
      let finalUrl = input.url;
      let contentType = "text/html; charset=utf-8";
      let rawBuffer: Buffer;

      if (mode === "browser") {
        const rendered = await this.fetchWithBrowser(input.url);
        finalUrl = rendered.finalUrl;
        rawBuffer = Buffer.from(rendered.html, "utf8");
      } else {
        const fetched = await safeFetch(input.url, {
          timeoutMs: appConfig.browserTimeoutMs,
          maxBytes: appConfig.maxHttpResponseBytes,
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Windows NT 10.0; Win64; x64) BavaAtlas/0.1",
            Accept:
              "text/html,application/xhtml+xml,application/pdf,application/xml;q=0.9,*/*;q=0.8",
          },
        });

        if (fetched.status >= 400) {
          throw new Error(`Target URL returned HTTP ${fetched.status}`);
        }

        finalUrl = fetched.finalUrl;
        contentType = fetched.contentType || contentType;
        rawBuffer = fetched.body;

        if (!isPdfResponse(finalUrl, contentType, rawBuffer) && mode === "auto") {
          const previewHtml = rawBuffer.toString("utf8");
          const previewExtracted = extractHtmlDocument(previewHtml, finalUrl);
          if (needsBrowserFallback(previewExtracted.plainText, previewHtml)) {
            const rendered = await this.fetchWithBrowser(finalUrl);
            fetcher = "browser";
            finalUrl = rendered.finalUrl;
            contentType = "text/html; charset=utf-8";
            rawBuffer = Buffer.from(rendered.html, "utf8");
          }
        }
      }

      const isPdf = isPdfResponse(finalUrl, contentType, rawBuffer);
      const savedRaw = await this.fileStore.saveRawArtifact(
        isPdf ? "pdf" : "html",
        isPdf ? "pdf" : "html",
        rawBuffer,
      );

      let title = finalUrl;
      let canonicalUrl = finalUrl;
      let doi: string | null = null;
      let authors: string[] = [];
      let publishedAt: string | null = null;
      let language: string | null = null;
      let markdown = "";
      let plainText = "";
      let sections: DocumentSection[] = [];
      let links: ExtractedPageLink[] = [];
      let extractor = "readability";
      let cleaningStats: CleaningStats = {
        rawCharCount: 0,
        cleanedCharCount: 0,
        reductionPercent: 0,
        removedNoiseLines: 0,
        removedDuplicateLines: 0,
        rawLinksCount: 0,
        keptLinksCount: 0,
        filteredLinksCount: 0,
        qualityFlag: "ok",
      };
      const contentKind = detectContentKind({
        mimeType: isPdf ? "application/pdf" : contentType,
        urlOrPath: finalUrl,
      });

      if (isPdf) {
        const absPdfPath = resolveSafePath(
          this.fileStore.rootDir,
          savedRaw.relativePath,
        );
        const fallbackTitle =
          path.basename(new URL(finalUrl).pathname) || "PDF Document";
        const pdfResult = await extractPdfDocument(absPdfPath, fallbackTitle);
        title = pdfResult.title;
        authors = pdfResult.authors;
        markdown = pdfResult.markdown;
        plainText = pdfResult.plainText;
        sections = pdfResult.sections;
        cleaningStats = pdfResult.cleaningStats;
        extractor = pdfResult.extractor;
      } else {
        const htmlResult = extractHtmlDocument(
          rawBuffer.toString("utf8"),
          finalUrl,
        );
        title = htmlResult.title;
        canonicalUrl = htmlResult.canonicalUrl;
        doi = htmlResult.doi;
        authors = htmlResult.authors;
        publishedAt = htmlResult.publishedAt;
        language = htmlResult.language;
        markdown = htmlResult.markdown;
        plainText = htmlResult.plainText;
        sections = htmlResult.sections;
        links = htmlResult.links;
        cleaningStats = htmlResult.cleaningStats;
        extractor = htmlResult.extractor;
      }

      const doc = this.db.createDocument({
        taskId: task.id,
        sourceModule,
        url: input.url,
        canonicalUrl,
        doi,
        title,
        authors,
        publishedAt,
        language,
        verificationStatus: plainText.length > 0 ? "partially_verified" : "unverified",
        sectionsCount: sections.length,
      });

      const savedExtracted = await this.fileStore.saveExtractedDocument(
        doc.id,
        markdown,
        sections,
      );

      const artifact = this.db.addArtifact({
        documentId: doc.id,
        rawPath: savedRaw.relativePath,
        extractedPath: savedExtracted.markdownRelativePath,
        sectionsPath: savedExtracted.sectionsRelativePath,
        mimeType: isPdf ? "application/pdf" : "text/html",
        sizeBytes: savedRaw.sizeBytes,
        sha256: savedRaw.sha256,
      });

      this.db.addVerification({
        documentId: doc.id,
        level: "L1",
        tool: "sha256-mime-integrity",
        verdict: plainText.length > 0 ? "passed" : "warning_empty_text",
        details: {
          sha256: savedRaw.sha256,
          sizeBytes: savedRaw.sizeBytes,
          mimeType: artifact.mimeType,
          fetcher,
          extractor,
          sectionsCount: sections.length,
        },
      });

      this.db.indexDocumentContent({
        documentId: doc.id,
        title: doc.title,
        summary: doc.summary,
        content: plainText || markdown,
        doi: doc.doi,
        authors,
      });

      const durationMs = Date.now() - startedAt;
      this.db.updateTask(task.id, {
        status: "completed",
        stats: {
          documentId: doc.id,
          fetcher,
          extractor,
          sizeBytes: savedRaw.sizeBytes,
          sectionsCount: sections.length,
          linksFound: links.length,
          durationMs,
        },
      });

      await this.fileStore.saveTaskTrace(task.id, {
        taskId: task.id,
        module: sourceModule,
        url: input.url,
        finalUrl,
        fetcher,
        extractor,
        deduplicated: savedRaw.existed,
        sizeBytes: savedRaw.sizeBytes,
        sectionsCount: sections.length,
        linksFound: links.length,
        durationMs,
        completedAt: new Date().toISOString(),
      });

      return {
        taskId: task.id,
        document: doc,
        artifact,
        contentKind,
        fetcher,
        extractor,
        deduplicated: savedRaw.existed,
        durationMs,
        cleanText: markdownToCleanText(markdown),
        markdown,
        sections,
        links,
        cleaningStats,
      };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Acquisition failed";
      this.db.updateTask(task.id, {
        status: "failed",
        error: message,
      });
      throw error;
    }
  }

  private async fetchWithBrowser(
    url: string,
  ): Promise<{ finalUrl: string; html: string }> {
    const session = await this.browserService.createSession({
      enableSsrfGuard: true,
    });

    try {
      await session.page.goto(url, {
        waitUntil: "domcontentloaded",
        timeout: appConfig.browserTimeoutMs,
      });

      await session.page
        .waitForLoadState("networkidle", { timeout: 8_000 })
        .catch(() => undefined);

      const finalUrl = session.page.url() || url;
      const html = await session.page.content();
      return { finalUrl, html };
    } finally {
      await this.browserService.closeSession(session);
    }
  }
}
