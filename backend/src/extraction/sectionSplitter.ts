import type { DocumentSection } from "../storage/fileStore";

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

/**
 * Splits a Markdown document into structured sections by headings (#, ##, ###)
 * for Progressive Disclosure (get_document_outline -> get_document_section).
 */
export function splitMarkdownIntoSections(
  markdown: string,
  fallbackTitle = "Document",
): DocumentSection[] {
  const normalized = markdown.replace(/\r\n/g, "\n").trim();
  if (!normalized) {
    return [];
  }

  const lines = normalized.split("\n");
  const rawSections: Array<{ title: string; level: number; lines: string[] }> = [];

  let currentTitle = fallbackTitle;
  let currentLevel = 1;
  let currentLines: string[] = [];

  for (const line of lines) {
    const headingMatch = line.match(/^(#{1,3})\s+(.+?)\s*$/);
    if (headingMatch) {
      if (currentLines.join("\n").trim().length > 0) {
        rawSections.push({
          title: currentTitle,
          level: currentLevel,
          lines: currentLines,
        });
      }
      currentLevel = headingMatch[1].length;
      currentTitle = headingMatch[2].replace(/#+$/, "").trim();
      currentLines = [];
    } else {
      currentLines.push(line);
    }
  }

  if (currentLines.join("\n").trim().length > 0 || rawSections.length === 0) {
    rawSections.push({
      title: currentTitle,
      level: currentLevel,
      lines: currentLines,
    });
  }

  return rawSections.map((sec, index) => {
    const content = sec.lines.join("\n").trim();
    return {
      sectionId: `sec-${index + 1}`,
      title: sec.title || `Section ${index + 1}`,
      level: sec.level,
      charCount: content.length,
      estimatedTokens: estimateTokens(content),
      content,
    };
  });
}
