import assert from "node:assert/strict";
import test from "node:test";

import { extractJatsXml } from "../src/extraction/jatsXmlExtractor";
import {
  buildEuropePmcQuery,
  reconstructOpenAlexAbstract,
} from "../src/gateway/science/ScienceService";

test("extractJatsXml extracts structured clinical sections and strips References", () => {
  const sampleXml = `
    <article>
      <front>
        <article-meta>
          <title-group>
            <article-title>Metformin and Glycemic Control in Type 2 Diabetes</article-title>
          </title-group>
          <abstract>
            <p>Randomized clinical trial evaluating HbA1c reduction over 24 weeks.</p>
          </abstract>
        </article-meta>
      </front>
      <body>
        <sec>
          <title>Methods</title>
          <p>We enrolled 420 adult patients receiving 1000 mg metformin daily.</p>
        </sec>
        <sec>
          <title>Results</title>
          <p>Mean HbA1c decreased by 1.3% (p &lt; 0.001) compared to baseline.</p>
        </sec>
      </body>
      <back>
        <ref-list>
          <title>References</title>
          <ref><mixed-citation>Smith et al. 2019 Old Reference Noise</mixed-citation></ref>
        </ref-list>
      </back>
    </article>
  `;

  const extracted = extractJatsXml(sampleXml);
  assert.equal(extracted.title, "Metformin and Glycemic Control in Type 2 Diabetes");
  assert.ok(extracted.cleanText.includes("HbA1c reduction over 24 weeks"));
  assert.ok(extracted.cleanText.includes("Mean HbA1c decreased by 1.3%"));
  assert.ok(!extracted.cleanText.includes("Old Reference Noise"));
  assert.ok(extracted.sections.some((s) => s.title === "Methods"));
  assert.ok(extracted.sections.some((s) => s.title === "Results"));
});

test("buildEuropePmcQuery combines topic, Open Access, year, and journal filters", () => {
  const q = buildEuropePmcQuery({
    query: "type 2 diabetes metformin",
    openAccessOnly: true,
    fromYear: 2021,
    journal: "Diabetes Care",
  });

  assert.equal(
    q,
    '(type 2 diabetes metformin) AND OPEN_ACCESS:Y AND PUB_YEAR:[2021 TO 2099] AND JOURNAL:"Diabetes Care"',
  );
});

test("reconstructOpenAlexAbstract restores readable text from inverted index", () => {
  const abstract = reconstructOpenAlexAbstract({
    Metformin: [0],
    reduces: [1],
    HbA1c: [2],
    in: [3],
    "diabetes.": [4],
  });
  assert.equal(abstract, "Metformin reduces HbA1c in diabetes.");
});
