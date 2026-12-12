import assert from "node:assert/strict";
import test from "node:test";

import { extractHtmlDocument } from "../src/extraction/htmlExtractor";

test("extractHtmlDocument parses Readability Markdown, sections, DOI, and outbound links", () => {
  const sampleHtml = `
    <!doctype html>
    <html lang="en">
      <head>
        <title>Clinical Trial of Metformin in Type 2 Diabetes</title>
        <link rel="canonical" href="https://journal.example.org/articles/t2d-metformin" />
        <meta name="citation_doi" content="10.1234/med.2026.0042" />
        <meta name="citation_author" content="Dr. Eva Novakova" />
      </head>
      <body>
        <article>
          <h1>Clinical Trial of Metformin in Type 2 Diabetes</h1>
          <h2>Abstract</h2>
          <p>This study evaluates long-term glycemic control in adult patients with type 2 diabetes receiving metformin therapy across twelve months of clinical follow-up.</p>
          <h2>Results</h2>
          <p>Mean HbA1c decreased significantly by 1.2 percent compared with baseline. See the <a href="/datasets/t2d-outcomes.csv">Dataset CSV</a> and <a href="https://europepmc.org/article/PMC999999">Europe PMC record</a>.</p>
        </article>
      </body>
    </html>
  `;

  const result = extractHtmlDocument(
    sampleHtml,
    "https://journal.example.org/articles/t2d-metformin?ref=home",
  );

  assert.equal(result.title, "Clinical Trial of Metformin in Type 2 Diabetes");
  assert.equal(result.canonicalUrl, "https://journal.example.org/articles/t2d-metformin");
  assert.equal(result.doi, "10.1234/med.2026.0042");
  assert.deepEqual(result.authors, ["Dr. Eva Novakova"]);
  assert.equal(result.language, "en");
  assert.ok(result.markdown.includes("HbA1c decreased significantly"));
  assert.ok(result.sections.length >= 2);
  assert.equal(result.links.length, 2);
  assert.equal(
    result.links[0].url,
    "https://journal.example.org/datasets/t2d-outcomes.csv",
  );
});
