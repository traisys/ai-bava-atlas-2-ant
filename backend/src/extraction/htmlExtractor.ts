import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import TurndownService from "turndown";

import {
  cleanTextContent,
  filterAndClassifyLinks,
  type CleanedLinkItem,
  type CleaningStats,
  type RawLinkItem,
} from "../processing";
import type { DocumentSection } from "../storage/fileStore";
import { splitMarkdownIntoSections } from "./sectionSplitter";

export type ExtractedPageLink = CleanedLinkItem;

export interface HtmlExtractionResult {
  title: string;
  canonicalUrl: string;
  doi: string | null;
  authors: string[];
  publishedAt: string | null;
  language: string | null;
  markdown: string;
  plainText: string;
  sections: DocumentSection[];
  links: ExtractedPageLink[];
  cleaningStats: CleaningStats;
  extractor: string;
}

const DOI_REGEX = /\b(10\.\d{4,9}\/[-._;()/:A-Z0-9]+)\b/i;

const NOISE_DOM_SELECTORS = [
  "script",
  "style",
  "noscript",
  "iframe",
  "nav",
  "footer",
  "aside",
  "[role='navigation']",
  "[role='banner']",
  "[role='contentinfo']",
  "[aria-hidden='true']",
  "[id*='cookie' i]",
  "[class*='cookie-banner' i]",
  "[class*='cookie-consent' i]",
];

function createTurndown(): TurndownService {
  const turndown = new TurndownService({
    headingStyle: "atx",
    codeBlockStyle: "fenced",
    bulletListMarker: "-",
  });

  turndown.remove(["script", "style", "noscript", "iframe"]);
  return turndown;
}

function getMetaContent(doc: Document, selectors: string[]): string | null {
  for (const selector of selectors) {
    const el = doc.querySelector(selector);
    const content = el?.getAttribute("content")?.trim();
    if (content) {
      return content;
    }
  }
  return null;
}

function extractDoi(doc: Document, text: string): string | null {
  const metaDoi = getMetaContent(doc, [
    'meta[name="citation_doi"]',
    'meta[name="dc.identifier"]',
    'meta[name="DC.Identifier"]',
    'meta[name="prism.doi"]',
  ]);

  if (metaDoi) {
    const match = metaDoi.match(DOI_REGEX);
    if (match) {
      return match[1].replace(/[.,;)]+$/, "");
    }
  }

  const textMatch = text.slice(0, 6000).match(DOI_REGEX);
  return textMatch ? textMatch[1].replace(/[.,;)]+$/, "") : null;
}

function extractAuthors(doc: Document, byline?: string | null): string[] {
  const metaAuthors = Array.from(
    doc.querySelectorAll(
      'meta[name="citation_author"], meta[name="author"], meta[name="dc.creator"]',
    ),
  )
    .map((el) => el.getAttribute("content")?.trim() ?? "")
    .filter(Boolean);

  if (metaAuthors.length > 0) {
    return Array.from(new Set(metaAuthors));
  }

  if (byline && byline.trim()) {
    return byline
      .split(/,|;|\band\b/i)
      .map((item) => item.trim())
      .filter((item) => item.length > 1 && item.length < 80);
  }

  return [];
}

function collectRawLinks(doc: Document, baseUrl: string, limit = 150): RawLinkItem[] {
  const links: RawLinkItem[] = [];

  for (const anchor of Array.from(doc.querySelectorAll("a[href]"))) {
    const rawHref = anchor.getAttribute("href")?.trim();
    if (!rawHref || rawHref.startsWith("#") || rawHref.startsWith("javascript:")) {
      continue;
    }

    try {
      const resolved = new URL(rawHref, baseUrl);
      if (resolved.protocol !== "http:" && resolved.protocol !== "https:") {
        continue;
      }

      const title =
        anchor.textContent?.replace(/\s+/g, " ").trim() ||
        anchor.getAttribute("title")?.trim() ||
        resolved.pathname;

      links.push({
        url: resolved.toString(),
        title: title.slice(0, 160),
      });

      if (links.length >= limit) {
        break;
      }
    } catch {
      // Ignore malformed URLs
    }
  }

  return links;
}

function pruneNoiseDomNodes(doc: Document): void {
  for (const selector of NOISE_DOM_SELECTORS) {
    try {
      for (const node of Array.from(doc.querySelectorAll(selector))) {
        node.remove();
      }
    } catch {
      // Ignore unsupported CSS4 selectors in linkedom
    }
  }
}

export function extractHtmlDocument(
  html: string,
  pageUrl: string,
): HtmlExtractionResult {
  const { document } = parseHTML(html);

  const canonicalHref =
    document.querySelector('link[rel="canonical"]')?.getAttribute("href")?.trim() ??
    "";
  let canonicalUrl = pageUrl;
  if (canonicalHref) {
    try {
      canonicalUrl = new URL(canonicalHref, pageUrl).toString();
    } catch {
      canonicalUrl = pageUrl;
    }
  }

  const language =
    document.documentElement?.getAttribute("lang")?.trim() ||
    getMetaContent(document, ['meta[http-equiv="content-language"]']) ||
    null;

  const publishedAt = getMetaContent(document, [
    'meta[name="citation_publication_date"]',
    'meta[property="article:published_time"]',
    'meta[name="pubdate"]',
    'meta[name="date"]',
  ]);

  const rawTitle =
    getMetaContent(document, ['meta[property="og:title"]', 'meta[name="citation_title"]']) ||
    document.querySelector("h1")?.textContent?.replace(/\s+/g, " ").trim() ||
    document.title?.replace(/\s+/g, " ").trim() ||
    pageUrl;

  // Collect links before pruning nav/footer so dataset/article links aren't missed,
  // then run LinkFilterProcessor to strip noise and tracking parameters
  const rawLinks = collectRawLinks(document, pageUrl);
  const filteredLinks = filterAndClassifyLinks(rawLinks);

  const rawBodyTextLen = (document.body?.textContent ?? "").length;
  const cleanedDom = document.cloneNode(true) as Document;
  pruneNoiseDomNodes(cleanedDom);

  const turndown = createTurndown();
  let markdown = "";
  let plainText = "";
  let title = rawTitle;
  let byline: string | null = null;
  let extractor = "readability";

  try {
    const readabilityDoc = cleanedDom.cloneNode(true) as Document;
    const reader = new Readability(readabilityDoc);
    const article = reader.parse();

    const articleText = article?.textContent ?? "";
    if (article && article.content && articleText.trim().length > 100) {
      title = article.title?.trim() || rawTitle;
      byline = article.byline ?? null;
      markdown = turndown.turndown(article.content).trim();
      plainText = articleText.replace(/\s+/g, " ").trim();
    }
  } catch {
    // Fall back to semantic root extraction below
  }

  if (!markdown) {
    extractor = "fallback-dom";
    const root =
      cleanedDom.querySelector("main") ??
      cleanedDom.querySelector("article") ??
      cleanedDom.body;

    if (root) {
      markdown = turndown.turndown(root.innerHTML).trim();
      plainText = (root.textContent ?? "").replace(/\s+/g, " ").trim();
    }
  }

  const rawMarkdown = markdown.startsWith("#")
    ? markdown
    : `# ${title}\n\n${markdown}`;

  // Pass through shared deterministic TextContentProcessor
  const cleaned = cleanTextContent(rawMarkdown, true);
  const finalMarkdown = cleaned.cleanedText;
  const cleanedPlainText = plainText
    ? cleanTextContent(plainText, false).cleanedText
    : finalMarkdown;

  const sections = splitMarkdownIntoSections(finalMarkdown, title);
  const authors = extractAuthors(document, byline);
  const doi = extractDoi(document, cleanedPlainText);

  const overallBaseline = Math.max(rawBodyTextLen, cleaned.rawCharCount);
  const reductionPercent =
    overallBaseline > 0
      ? Math.max(
          0,
          Math.round(
            ((overallBaseline - cleaned.cleanedCharCount) / overallBaseline) *
              100,
          ),
        )
      : 0;

  return {
    title,
    canonicalUrl,
    doi,
    authors,
    publishedAt,
    language,
    markdown: finalMarkdown,
    plainText: cleanedPlainText,
    sections,
    links: filteredLinks.links,
    cleaningStats: {
      rawCharCount: overallBaseline,
      cleanedCharCount: cleaned.cleanedCharCount,
      reductionPercent,
      removedNoiseLines: cleaned.removedNoiseLines,
      removedDuplicateLines: cleaned.removedDuplicateLines,
      rawLinksCount: filteredLinks.rawCount,
      keptLinksCount: filteredLinks.keptCount,
      filteredLinksCount: filteredLinks.filteredCount,
      qualityFlag: cleaned.qualityFlag,
    },
    extractor,
  };
}
