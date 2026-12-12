import assert from "node:assert/strict";
import test from "node:test";

import {
  cleanTextContent,
  defaultContentRegistry,
  detectContentKind,
  filterAndClassifyLinks,
  markdownToCleanText,
} from "../src/processing";

test("detectContentKind classifies text, document, archive, image, video, and audio", () => {
  assert.equal(detectContentKind({ mimeType: "text/html; charset=utf-8" }), "text");
  assert.equal(detectContentKind({ mimeType: "application/pdf" }), "document");
  assert.equal(detectContentKind({ urlOrPath: "https://example.com/data.zip" }), "archive");
  assert.equal(detectContentKind({ urlOrPath: "https://example.com/chart.png" }), "image");
  assert.equal(detectContentKind({ urlOrPath: "https://example.com/lecture.mp4" }), "video");
  assert.equal(detectContentKind({ mimeType: "audio/mpeg" }), "audio");
});

test("TextContentProcessor removes boilerplate & duplicates while preserving numbers, units, and lists", () => {
  const dirtyText = [
    "Skip to main content",
    "Accept all cookies",
    "",
    "# Type 2 Diabetes Clinical Study",
    "",
    "1. Mean HbA1c dropped from 8.4% to 7.2% (p < 0.05).",
    "2. Patients received 1000 mg metformin daily for 12 weeks.",
    "",
    "Patients with diabe-",
    "tes showed strong improvement.",
    "Patients with diabetes showed strong improvement.",
    "",
    "",
    "",
    "Subscribe to newsletter",
    "[]()",
    "Přijmout vše",
  ].join("\n");

  const result = cleanTextContent(dirtyText, true);

  assert.ok(result.cleanedText.includes("8.4% to 7.2% (p < 0.05)"));
  assert.ok(result.cleanedText.includes("1. Mean HbA1c"));
  assert.ok(result.cleanedText.includes("2. Patients received 1000 mg"));
  assert.ok(result.cleanedText.includes("Patients with diabetes showed strong improvement."));
  assert.ok(!result.cleanedText.includes("Accept all cookies"));
  assert.ok(!result.cleanedText.includes("Subscribe to newsletter"));
  assert.ok(!result.cleanedText.includes("Přijmout vše"));
  assert.ok(!result.cleanedText.includes("[]()"));
  assert.equal(result.removedNoiseLines, 4);
  assert.equal(result.removedDuplicateLines, 1);
  assert.equal(result.qualityFlag, "ok");
});

test("LinkFilterProcessor strips tracking params, drops noise links, and classifies resource types", () => {
  const rawLinks = [
    { url: "https://example.com/paper.pdf?utm_source=twitter&fbclid=123", title: "Full PDF" },
    { url: "https://example.com/paper.pdf", title: "Full PDF duplicate" },
    { url: "https://example.com/login", title: "Sign in" },
    { url: "https://example.com/privacy-policy", title: "Privacy Policy" },
    { url: "https://facebook.com/sharer/sharer.php?u=test", title: "Share" },
    { url: "https://cdn.example.com/figures/fig1.png", title: "Figure 1" },
    { url: "https://cdn.example.com/videos/demo.mp4", title: "Demo video" },
    { url: "https://data.example.com/train.parquet", title: "Training data" },
    { url: "https://data.example.com/bundle.zip", title: "Bundle archive" },
  ];

  const result = filterAndClassifyLinks(rawLinks);
  assert.equal(result.keptCount, 5);
  assert.equal(result.filteredCount, 4);

  const byKind = Object.fromEntries(result.links.map((item) => [item.kind, item.url]));
  assert.equal(byKind.pdf, "https://example.com/paper.pdf");
  assert.equal(byKind.image, "https://cdn.example.com/figures/fig1.png");
  assert.equal(byKind.video, "https://cdn.example.com/videos/demo.mp4");
  assert.equal(byKind.dataset, "https://data.example.com/train.parquet");
  assert.equal(byKind.archive, "https://data.example.com/bundle.zip");
});

test("defaultContentRegistry registers processors for text and document kinds", () => {
  const textProcessors = defaultContentRegistry.listForKind("text");
  assert.ok(textProcessors.some((p) => p.id === "text-cleaner"));
  assert.ok(textProcessors.some((p) => p.id === "link-filter"));
});

test("markdownToCleanText strips headings, link brackets, logos, and rules while keeping readable paragraphs", () => {
  const md = [
    "## [Spaces](/spaces) [![Hugging Face's logo](/front/assets/logo.svg)](/)",
    "",
    "* * *",
    "",
    "[!](/baidu)",
    "[baidu](/baidu)",
    "/",
    "[Unlimited-SVG](/spaces/baidu/Unlimited-SVG)",
    "",
    "### Clinical Findings",
    "Patients showed **HbA1c reduction of 1.2%** after 12 weeks.",
  ].join("\n");

  const clean = markdownToCleanText(md);
  assert.ok(!clean.includes("##"));
  assert.ok(!clean.includes("* * *"));
  assert.ok(!clean.includes("](/"));
  assert.ok(!clean.includes("logo.svg"));
  assert.ok(!clean.includes("**"));
  assert.ok(clean.includes("Clinical Findings"));
  assert.ok(clean.includes("Patients showed HbA1c reduction of 1.2% after 12 weeks."));
});
