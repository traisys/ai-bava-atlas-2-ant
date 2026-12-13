import { parseHTML } from "linkedom";

import { cleanTextContent, markdownToCleanText } from "../processing";
import type { DocumentSection } from "../storage/fileStore";
import { splitMarkdownIntoSections } from "./sectionSplitter";

export interface JatsExtractionResult {
  title: string;
  abstract: string;
  markdown: string;
  cleanText: string;
  sections: DocumentSection[];
}

function cleanInlineWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function extractParagraphs(container: Element): string {
  const paragraphs = Array.from(container.querySelectorAll("p"))
    .map((p) => cleanInlineWhitespace(p.textContent ?? ""))
    .filter((line) => line.length > 0);

  if (paragraphs.length > 0) {
    return paragraphs.join("\n\n");
  }

  return cleanInlineWhitespace(container.textContent ?? "");
}

/**
 * Extracts clean, structured scientific article text from Europe PMC / PMC JATS XML.
 * Automatically strips <ref-list> (References) and <back> boilerplate so training
 * corpora stay concise and high-signal.
 */
export function extractJatsXml(
  xml: string,
  fallbackTitle = "Scientific Article",
): JatsExtractionResult {
  // Wrap in a container so linkedom parses XML tags cleanly
  const { document } = parseHTML(`<html><body>${xml}</body></html>`);

  // Remove reference lists, acknowledgments, and funding noise before reading body
  for (const selector of ["ref-list", "back", "table-wrap-foot", "fn-group", "xref[ref-type='bibr']"]) {
    for (const node of Array.from(document.querySelectorAll(selector))) {
      node.remove();
    }
  }

  const titleNode = document.querySelector("article-title");
  const title = cleanInlineWhitespace(titleNode?.textContent ?? "") || fallbackTitle;

  const abstractNode = document.querySelector("abstract");
  const abstractText = abstractNode ? extractParagraphs(abstractNode) : "";

  const mdParts: string[] = [`# ${title}`];
  if (abstractText) {
    mdParts.push("## Abstract", abstractText);
  }

  const bodyNode = document.querySelector("body > article > body") ?? document.querySelector("body body");
  if (bodyNode) {
    const topSections = Array.from(bodyNode.children).filter(
      (el) => el.tagName.toLowerCase() === "sec",
    );

    if (topSections.length > 0) {
      for (const sec of topSections) {
        const secTitleEl = Array.from(sec.children).find(
          (child) => child.tagName.toLowerCase() === "title",
        );
        const secTitle = cleanInlineWhitespace(secTitleEl?.textContent ?? "");
        if (secTitleEl) {
          secTitleEl.remove();
        }
        const secBody = extractParagraphs(sec);
        if (!secBody) continue;

        if (secTitle) {
          mdParts.push(`## ${secTitle}`, secBody);
        } else {
          mdParts.push(secBody);
        }
      }
    } else {
      const bodyText = extractParagraphs(bodyNode);
      if (bodyText) {
        mdParts.push("## Full Text", bodyText);
      }
    }
  }

  const rawMarkdown = mdParts.join("\n\n");
  const cleaned = cleanTextContent(rawMarkdown, true);
  const markdown = cleaned.cleanedText;
  const cleanText = markdownToCleanText(markdown);
  const sections = splitMarkdownIntoSections(markdown, title);

  return {
    title,
    abstract: abstractText,
    markdown,
    cleanText,
    sections,
  };
}
