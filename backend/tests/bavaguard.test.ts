import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import type { ApiGatewayClient } from "../src/gateway/api/ApiGatewayClient";
import {
  BavaGuardFeedService,
  parseRssOrAtomFeed,
} from "../src/gateway/bavaguard/BavaGuardFeedService";
import { BavaDatabase } from "../src/storage/database";

test("parseRssOrAtomFeed parses RSS 2.0 items with CDATA and HTML entities", () => {
  const rss = `<?xml version="1.0" encoding="UTF-8"?>
  <rss version="2.0"><channel>
    <item>
      <title><![CDATA[Critical Windows Kernel Fix &amp; AI Defense]]></title>
      <link>https://example.com/security/post-1</link>
      <guid>post-1</guid>
      <pubDate>Tue, 15 Dec 2026 09:00:00 GMT</pubDate>
      <description><![CDATA[<p>Details about <b>CVE-2026-1234</b>.</p>]]></description>
      <category>Windows</category>
      <category>AI Security</category>
    </item>
  </channel></rss>`;

  const items = parseRssOrAtomFeed(rss);
  assert.equal(items.length, 1);
  assert.equal(items[0].title, "Critical Windows Kernel Fix & AI Defense");
  assert.equal(items[0].url, "https://example.com/security/post-1");
  assert.equal(items[0].summary, "Details about CVE-2026-1234.");
  assert.deepEqual(items[0].tags, ["Windows", "AI Security"]);
});

test("parseRssOrAtomFeed parses Atom entries (arXiv style)", () => {
  const atom = `<?xml version="1.0" encoding="UTF-8"?>
  <feed xmlns="http://www.w3.org/2005/Atom">
    <entry>
      <id>http://arxiv.org/abs/2612.00001v1</id>
      <published>2026-12-15T12:00:00Z</published>
      <title>Defending Autonomous Agents Against Prompt Injection</title>
      <summary>We evaluate runtime guardrails for tool-using agents.</summary>
      <link rel="alternate" type="text/html" href="http://arxiv.org/abs/2612.00001v1"/>
      <category term="cs.CR"/>
      <category term="cs.AI"/>
    </entry>
  </feed>`;

  const items = parseRssOrAtomFeed(atom);
  assert.equal(items.length, 1);
  assert.equal(items[0].title, "Defending Autonomous Agents Against Prompt Injection");
  assert.equal(items[0].url, "http://arxiv.org/abs/2612.00001v1");
  assert.deepEqual(items[0].tags, ["cs.CR", "cs.AI"]);
});

test("BavaGuardFeedService refreshes, deduplicates in SQLite, isolates failing sources, and exports Markdown", async () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "bavaguard-test-"));
  const db = new BavaDatabase(path.join(tempDir, "test.sqlite"));

  try {
    const todayIso = new Date().toISOString();
    const todayYmd = todayIso.slice(0, 10);

    const mockGateway = {
      getJson: async (url: string) => {
        if (url.includes("known_exploited_vulnerabilities")) {
          return {
            vulnerabilities: [
              {
                cveID: "CVE-2026-9999",
                vendorProject: "Microsoft",
                product: "Windows",
                vulnerabilityName: "Kernel Elevation of Privilege",
                dateAdded: todayYmd,
                shortDescription: "Actively exploited kernel flaw.",
                requiredAction: "Apply vendor patch immediately.",
                knownRansomwareCampaignUse: "Known",
              },
            ],
          };
        }
        if (url.includes("api.github.com/advisories")) {
          throw new Error("Simulated rate limit");
        }
        return [];
      },
      getText: async () => "",
    } as unknown as ApiGatewayClient;

    const service = new BavaGuardFeedService(db, mockGateway);
    const first = await service.refreshDigest({
      windowDays: 7,
      sourceIds: ["cisa_kev", "github_advisories"],
    });

    assert.equal(first.run.status, "partial");
    assert.equal(first.run.totalFetched, 1);
    assert.equal(first.run.newItems, 1);
    assert.equal(first.items.length, 1);
    assert.equal(first.items[0].severity, "critical");

    // Second refresh should deduplicate (0 new items)
    const second = await service.refreshDigest({
      windowDays: 7,
      sourceIds: ["cisa_kev"],
    });
    assert.equal(second.run.status, "completed");
    assert.equal(second.run.newItems, 0);
    assert.equal(second.totalStoredCount, 1);

    const md = service.formatDigestMarkdown(second.items, 7);
    assert.match(md, /# BavaGuard Security Intelligence Digest/);
    assert.match(md, /CVE-2026-9999/);
  } finally {
    db.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});
