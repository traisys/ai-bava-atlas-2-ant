import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { ResearchBundleService } from "../src/acquisition/ResearchBundleService";
import type { UniversalAcquisitionService } from "../src/acquisition/UniversalAcquisitionService";
import {
  AiConnectorClient,
  splitBundleIntoChunks,
} from "../src/gateway/ai/AiConnectorClient";
import { BavaDatabase } from "../src/storage/database";

test("splitBundleIntoChunks splits large numbered Markdown bundles along source boundaries", () => {
  const part1 = "## [1] First Article\n" + "A".repeat(4000);
  const part2 = "\n## [2] Second Article\n" + "B".repeat(4000);
  const part3 = "\n## [3] Third Article\n" + "C".repeat(4000);
  const raw = `# Header\n${part1}${part2}${part3}`;

  const chunks = splitBundleIntoChunks(raw, 6500);
  assert.ok(chunks.length >= 2);
  assert.ok(chunks.every((c) => c.length <= 6500));
});

test("ResearchBundleService builds raw bundle with fallback and runs Map-Reduce AI synthesis", async () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "bava-bundles-test-"));
  const db = new BavaDatabase(path.join(tempDir, "test.sqlite"));

  try {
    const mockAcquisition = {
      acquireUrl: async ({ url }: { url: string }) => {
        if (url.includes("fail.example")) {
          throw new Error("Blocked 403");
        }
        return {
          fetcher: "http" as const,
          cleanText: `Full extracted content for ${url}. Mentions new compact ONNX model GuardNet-Mini.`,
          markdown: "",
          document: { title: "Extracted Title", publishedAt: "2026-12-16" },
        };
      },
    } as unknown as UniversalAcquisitionService;

    const seenTasks: string[] = [];
    const mockAi = new AiConnectorClient({ url: "http://mock.local" });
    mockAi.complete = async (_messages, options) => {
      seenTasks.push(options?.taskHint ?? "");
      return "## Thematic Report\n- GuardNet-Mini (ONNX) — https://ok.example/model-1";
    };

    const service = new ResearchBundleService(db, mockAcquisition, mockAi);

    const built = await service.buildBundle({
      module: "bavaguard",
      topic: "New compact AI models",
      fetchFullPages: true,
      items: [
        {
          title: "GuardNet-Mini Release",
          url: "https://ok.example/model-1",
          sourceName: "HF Models",
          summary: "Compact ONNX model",
        },
        {
          title: "Blocked Blog Post",
          url: "https://fail.example/post-2",
          sourceName: "Blog",
          summary: "Fallback summary about Windows security.",
        },
      ],
    });

    assert.equal(built.items.length, 2);
    assert.equal(built.items[0].ok, true);
    assert.equal(built.items[0].fetcher, "http");
    assert.equal(built.items[1].ok, false);
    assert.equal(built.items[1].fetcher, "fallback");
    assert.match(built.rawMarkdown, /GuardNet-Mini/);
    assert.match(built.rawMarkdown, /Fallback summary about Windows security/);

    const synthesized = await service.synthesizeBundle(
      built.id,
      "Какие появились новые компактные модели?",
    );
    assert.equal(synthesized.synthesisChunks, 1);
    assert.match(synthesized.synthesisMarkdown ?? "", /GuardNet-Mini/);
    assert.deepEqual(seenTasks, ["bundle_synthesis"]);

    const list = service.listBundles("bavaguard");
    assert.equal(list.length, 1);
    assert.equal(list[0].id, built.id);
  } finally {
    db.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});
