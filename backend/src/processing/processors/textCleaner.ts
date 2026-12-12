import type {
  ContentKind,
  ContentProcessor,
  ContentQualityFlag,
} from "../types";

export interface TextCleanInput {
  text: string;
  isMarkdown?: boolean;
}

export interface TextCleanOutput {
  cleanedText: string;
  rawCharCount: number;
  cleanedCharCount: number;
  reductionPercent: number;
  removedNoiseLines: number;
  removedDuplicateLines: number;
  qualityFlag: ContentQualityFlag;
}

const BOILERPLATE_EXACT_LINES = new Set([
  "skip to content",
  "skip to main content",
  "skip navigation",
  "accept all",
  "accept all cookies",
  "accept cookies",
  "reject all",
  "manage cookies",
  "cookie settings",
  "cookie preferences",
  "sign in",
  "log in",
  "sign up",
  "create account",
  "register",
  "subscribe",
  "subscribe to newsletter",
  "share",
  "share this article",
  "print",
  "back to top",
  "read more",
  "loading...",
  "advertisement",
  // Czech
  "přijmout vše",
  "souhlasím",
  "povolit vše",
  "přihlásit se",
  "registrovat se",
  "přeskočit na obsah",
  // Russian
  "принять все",
  "принять все cookie",
  "принять cookie",
  "войти",
  "регистрация",
  "подписаться",
  "поделиться",
  "перейти к основному содержимому",
  "реклама",
]);

const BLOCK_PAGE_MARKERS = [
  "verify you are human",
  "attention required! | cloudflare",
  "just a moment...",
  "access denied",
  "enable javascript and cookies to continue",
  "please complete the captcha",
];

function normalizeForComparison(line: string): string {
  return line
    .replace(/^[-*•>\s#]+/, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function isNoiseLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) {
    return false;
  }

  // Empty markdown links, empty headings, horizontal rules, standalone punctuation
  if (/^#{1,6}\s*$/.test(trimmed)) {
    return true;
  }
  if (/^\[\s*\]\(\s*[^)]*\)\s*$/.test(trimmed)) {
    return true;
  }
  if (/^(\*\s*){3,}$|^(-+\s*){3,}$|^(_+\s*){3,}$/.test(trimmed)) {
    return true;
  }
  if (/^[\/|•·!]+$/.test(trimmed)) {
    return true;
  }

  const normalized = normalizeForComparison(trimmed);
  if (BOILERPLATE_EXACT_LINES.has(normalized)) {
    return true;
  }

  return false;
}

function detectQualityFlag(cleanedText: string): ContentQualityFlag {
  const plainLength = cleanedText.replace(/[#*_`[\]()]/g, "").trim().length;
  const lower = cleanedText.toLowerCase();

  if (
    plainLength < 1200 &&
    BLOCK_PAGE_MARKERS.some((marker) => lower.includes(marker))
  ) {
    return "suspected_block";
  }

  if (plainLength < 140) {
    return "low_text";
  }

  return "ok";
}

/**
 * Deterministic, model-free text & Markdown cleaner.
 * Preserves numbers, units, formulas, lists, tables, and punctuation,
 * while removing invisible characters, broken PDF hyphenations,
 * UI boilerplate lines, empty markdown stubs, and consecutive duplicate lines.
 */
export class TextContentProcessor
  implements ContentProcessor<TextCleanInput, TextCleanOutput>
{
  public readonly id = "text-cleaner";
  public readonly supportedKinds: readonly ContentKind[] = ["text", "document"];

  public process(input: TextCleanInput): TextCleanOutput {
    const raw = input.text ?? "";
    const rawCharCount = raw.length;

    // 1. Unicode normalization & removal of invisible/control characters (keep \n and \t)
    let normalized = raw
      .normalize("NFC")
      .replace(/\r\n?/g, "\n")
      .replace(/[\u200B-\u200D\uFEFF\u00AD]/g, "")
      .replace(/\u00A0/g, " ")
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");

    // 2. Rejoin words split across lines by PDF hyphenation (e.g. "diabe-\ntes" -> "diabetes")
    normalized = normalized.replace(/([A-Za-zА-Яа-яЁёÀ-ž]{2,})-\n([a-zа-яёà-ž]{2,})/g, "$1$2");

    // 3. Remove empty markdown links inline and trailing whitespace per line
    const rawLines = normalized.split("\n");
    const keptLines: string[] = [];
    let removedNoiseLines = 0;
    let removedDuplicateLines = 0;
    let previousNormalizedLine = "";

    for (const rawLine of rawLines) {
      const cleanedLine = rawLine
        .replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g, "")
        .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
        .replace(/\[\s*\]\([^)]*\)/g, "")
        .replace(/[ \t]{2,}/g, (match, offset: number) => (offset === 0 ? match : " "))
        .replace(/[ \t]+$/g, "");

      if (isNoiseLine(cleanedLine)) {
        removedNoiseLines += 1;
        continue;
      }

      const trimmed = cleanedLine.trim();
      if (trimmed === "") {
        keptLines.push("");
        previousNormalizedLine = "";
        continue;
      }

      // Skip exact consecutive duplicate lines (common in scraped nav/cards),
      // while preserving markdown tables and numbered/bulleted items
      const isStructuredLine =
        trimmed.startsWith("|") || /^([-*+]|\d+\.)\s+/.test(trimmed);
      const comparable = trimmed.toLowerCase();

      if (!isStructuredLine && comparable === previousNormalizedLine) {
        removedDuplicateLines += 1;
        continue;
      }

      keptLines.push(cleanedLine);
      previousNormalizedLine = comparable;
    }

    // 4. Collapse 3+ consecutive newlines into max 2
    const cleanedText = keptLines
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();

    const cleanedCharCount = cleanedText.length;
    const reductionPercent =
      rawCharCount > 0
        ? Math.max(0, Math.round(((rawCharCount - cleanedCharCount) / rawCharCount) * 100))
        : 0;

    return {
      cleanedText,
      rawCharCount,
      cleanedCharCount,
      reductionPercent,
      removedNoiseLines,
      removedDuplicateLines,
      qualityFlag: detectQualityFlag(cleanedText),
    };
  }
}

const defaultTextCleaner = new TextContentProcessor();

export function cleanTextContent(
  text: string,
  isMarkdown = true,
): TextCleanOutput {
  return defaultTextCleaner.process({ text, isMarkdown });
}

export function cleanPlainText(text: string): string {
  return defaultTextCleaner.process({ text, isMarkdown: false }).cleanedText;
}

/**
 * Converts Markdown into clean, readable plain text with preserved paragraphs,
 * lists, and numbers — without headings (#), link brackets [text](url),
 * image tags, horizontal rules, or inline formatting markers.
 */
export function markdownToCleanText(markdown: string): string {
  const stripped = markdown
    // Remove linked images and standalone images
    .replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    // Unwrap links [label](url) -> label (including multi-line link labels)
    .replace(/\[([^\]]+)\]\([^)]*\)/g, (_match, label: string) =>
      label.replace(/\s+/g, " ").trim(),
    )
    // Remove ATX heading markers (#, ##, ###)
    .replace(/^\s*#{1,6}\s+/gm, "")
    // Remove blockquote markers
    .replace(/^\s*>\s?/gm, "")
    // Remove code fences while keeping code lines
    .replace(/^\s*```[a-zA-Z0-9_-]*\s*$/gm, "")
    // Unwrap bold/italic/inline-code markers
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    // Unescape common markdown backslash escapes
    .replace(/\\([\\`*_{}[\]()#+\-.!])/g, "$1");

  return cleanPlainText(stripped);
}
