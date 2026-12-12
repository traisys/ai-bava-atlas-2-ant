import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";

import { AiConnectorClient } from "../src/gateway/ai/AiConnectorClient";

test("AiConnectorClient routes requests without hardcoded model names", async () => {
  const captured: { body: Record<string, unknown> | null } = { body: null };
  let receivedTaskHeader: string | undefined;

  const server = http.createServer((req, res) => {
    receivedTaskHeader = req.headers["x-bava-task"] as string | undefined;
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      captured.body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;

      let content = "OK";
      if (receivedTaskHeader === "triage_links") {
        content = JSON.stringify({
          decisions: [
            {
              url: "https://huggingface.co/datasets/medical-qa",
              keep: true,
              score: 0.95,
              reason: "Relevant clinical QA dataset",
            },
            {
              url: "https://example.com/ads",
              keep: false,
              score: 0.05,
              reason: "Advertising page",
            },
          ],
        });
      } else if (receivedTaskHeader === "process_raw_content") {
        content = JSON.stringify({
          summary: "Clean summary of clinical paper.",
          keyPoints: ["HbA1c decreased by 1.1%"],
          topics: ["diabetes", "metformin"],
          relevanceScore: 0.9,
        });
      }

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [{ message: { role: "assistant", content } }],
        }),
      );
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");

  const client = new AiConnectorClient({
    url: `http://127.0.0.1:${address.port}/v1/chat/completions`,
    timeoutMs: 5_000,
  });

  try {
    const health = await client.checkConnection();
    assert.equal(health.configured, true);
    assert.equal(health.reachable, true);
    assert.equal(captured.body?.model, undefined, "BavaAtlas must never hardcode a model field");

    const decisions = await client.triageLinks("Medical diabetes datasets", [
      { url: "https://huggingface.co/datasets/medical-qa", title: "Medical QA" },
      { url: "https://example.com/ads", title: "Buy now" },
    ]);
    assert.equal(decisions.length, 2);
    assert.equal(decisions[0].keep, true);
    assert.equal(decisions[1].keep, false);

    const processed = await client.processRawContent(
      "Extract clinical metrics",
      "Patients showed a 1.1% reduction in HbA1c over 12 weeks.",
    );
    assert.equal(processed.summary, "Clean summary of clinical paper.");
    assert.equal(processed.keyPoints.length, 1);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
