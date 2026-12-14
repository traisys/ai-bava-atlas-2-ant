import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { GuardrailsService } from "../src/core/guardrails";
import type { BavaCoreRuntime } from "../src/core/runtime";
import { BavaMcpServer } from "../src/mcp/mcpServer";
import { BavaDatabase } from "../src/storage/database";
import { FileStore } from "../src/storage/fileStore";

function createTestCore(): {
  tmpDir: string;
  db: BavaDatabase;
  fileStore: FileStore;
  guardrails: GuardrailsService;
  core: BavaCoreRuntime;
} {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "bava-mcp-test-"));
  const fileStore = new FileStore(tmpDir);
  const db = new BavaDatabase(path.join(tmpDir, "test.sqlite"));
  const guardrails = new GuardrailsService(db, {
    maxBulkItemsAuto: 2,
    maxBulkBytesAuto: 1024 * 1024,
    maxBulkItemsHardLimit: 5,
    maxBulkBytesHardLimit: 10 * 1024 * 1024,
  });

  const core = {
    database: db,
    fileStore,
    guardrails,
  } as unknown as BavaCoreRuntime;

  return { tmpDir, db, fileStore, guardrails, core };
}

test("GuardrailsService enforces auto threshold, HITL approval, rejection, and hard cap", () => {
  const { tmpDir, db, guardrails } = createTestCore();
  try {
    // 1. Small batch allowed immediately
    const small = guardrails.evaluateBulkOperation({
      module: "science",
      operationType: "export",
      summary: "2 items",
      estimatedItems: 2,
    });
    assert.equal(small.decision, "allow");

    // 2. Above hard limit is blocked
    const huge = guardrails.evaluateBulkOperation({
      module: "science",
      operationType: "export",
      summary: "20 items",
      estimatedItems: 20,
    });
    assert.equal(huge.decision, "blocked");

    // 3. Above auto threshold pauses for HITL approval
    const medium = guardrails.evaluateBulkOperation({
      module: "science",
      operationType: "export",
      summary: "4 items",
      estimatedItems: 4,
    });
    assert.equal(medium.decision, "awaiting_approval");
    assert.ok(medium.taskId);

    const pending = guardrails.listPendingApprovals();
    assert.equal(pending.length, 1);
    assert.equal(pending[0].taskId, medium.taskId);

    // 4. Approving allows re-running with approvedTaskId
    const approved = guardrails.approveTask(medium.taskId);
    assert.equal(approved.ok, true);

    const resumed = guardrails.evaluateBulkOperation({
      module: "science",
      operationType: "export",
      summary: "4 items",
      estimatedItems: 4,
      approvedTaskId: medium.taskId,
    });
    assert.equal(resumed.decision, "allow");
    assert.equal(resumed.taskId, medium.taskId);

    // 5. Rejection transitions to cancelled
    const toReject = guardrails.evaluateBulkOperation({
      module: "huggingface",
      operationType: "download",
      summary: "3 items",
      estimatedItems: 3,
    });
    assert.equal(toReject.decision, "awaiting_approval");
    const rejected = guardrails.rejectTask(toReject.taskId!, "Too large");
    assert.equal(rejected.ok, true);
    assert.equal(rejected.task?.status, "cancelled");
  } finally {
    db.close();
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("BavaMcpServer supports initialize, tools/list, search_local, Progressive Disclosure, and HITL export_dataset", async () => {
  const { tmpDir, db, fileStore, core } = createTestCore();
  try {
    await fileStore.ensureDirectories();
    const mcp = new BavaMcpServer(core);

    // 1. initialize & tools/list
    const initResp = await mcp.handleJsonRpc({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
    });
    assert.ok(initResp?.result);

    const listResp = await mcp.handleJsonRpc({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
    });
    const tools = (listResp?.result as { tools: Array<{ name: string }> }).tools;
    const toolNames = tools.map((t) => t.name);
    for (const expected of [
      "search_local",
      "search_scientific",
      "fetch_and_extract",
      "verify_source",
      "get_document_outline",
      "get_document_section",
      "export_dataset",
    ]) {
      assert.ok(toolNames.includes(expected), `Missing MCP tool: ${expected}`);
    }

    // Seed 3 documents with sections
    const docIds: string[] = [];
    for (let i = 1; i <= 3; i += 1) {
      const doc = db.createDocument({
        sourceModule: "science",
        url: `https://example.org/paper-${i}`,
        doi: `10.1000/test.${i}`,
        title: `Type 2 Diabetes Study ${i}`,
        sectionsCount: 2,
      });
      docIds.push(doc.id);

      const raw = await fileStore.saveRawArtifact(
        "html",
        "html",
        Buffer.from(`<html><body>Paper ${i}</body></html>`, "utf8"),
      );
      const extracted = await fileStore.saveExtractedDocument(
        doc.id,
        `# Abstract\nMetformin outcomes ${i}\n\n# Results\nHbA1c lowered by ${i}.0%`,
        [
          {
            sectionId: "sec-1",
            title: "Abstract",
            level: 1,
            charCount: 20,
            estimatedTokens: 5,
            content: `Metformin outcomes ${i}`,
          },
          {
            sectionId: "sec-2",
            title: "Results",
            level: 1,
            charCount: 22,
            estimatedTokens: 6,
            content: `HbA1c lowered by ${i}.0%`,
          },
        ],
      );
      db.addArtifact({
        documentId: doc.id,
        mimeType: "text/html",
        rawPath: raw.relativePath,
        extractedPath: extracted.markdownRelativePath,
        sectionsPath: extracted.sectionsRelativePath,
        sha256: raw.sha256,
        sizeBytes: raw.sizeBytes,
      });
      db.indexDocumentContent({
        documentId: doc.id,
        title: doc.title,
        content: `Metformin outcomes ${i} HbA1c lowered`,
      });
    }

    // 2. search_local
    const searchRes = await mcp.callTool("search_local", { query: "Metformin" });
    assert.equal(searchRes.isError, undefined);
    const searchPayload = JSON.parse(searchRes.content[0].text) as {
      total: number;
    };
    assert.equal(searchPayload.total, 3);

    // 3. Progressive Disclosure: outline -> section
    const outlineRes = await mcp.callTool("get_document_outline", {
      documentId: docIds[0],
    });
    const outlinePayload = JSON.parse(outlineRes.content[0].text) as {
      totalSections: number;
      outline: Array<{ sectionId: string; title: string; content?: string }>;
    };
    assert.equal(outlinePayload.totalSections, 2);
    assert.equal(outlinePayload.outline[0].content, undefined);

    const sectionRes = await mcp.callTool("get_document_section", {
      documentId: docIds[0],
      sectionIndex: 1,
    });
    const sectionPayload = JSON.parse(sectionRes.content[0].text) as {
      title: string;
      content: string;
      navigation: { prevIndex: number | null; nextIndex: number | null };
    };
    assert.equal(sectionPayload.title, "Results");
    assert.match(sectionPayload.content, /HbA1c lowered/);
    assert.equal(sectionPayload.navigation.prevIndex, 0);
    assert.equal(sectionPayload.navigation.nextIndex, null);

    // 4. export_dataset triggers HITL for 3 docs (> auto limit 2), then succeeds after approval
    const exportPausedRes = await mcp.callTool("export_dataset", {
      documentIds: docIds,
      format: "jsonl",
      name: "diabetes_corpus",
    });
    const pausedPayload = JSON.parse(exportPausedRes.content[0].text) as {
      status: string;
      taskId: string;
    };
    assert.equal(pausedPayload.status, "awaiting_approval");
    assert.ok(pausedPayload.taskId);

    core.guardrails.approveTask(pausedPayload.taskId);

    const exportOkRes = await mcp.callTool("export_dataset", {
      documentIds: docIds,
      format: "jsonl",
      name: "diabetes_corpus",
      approvedTaskId: pausedPayload.taskId,
    });
    const okPayload = JSON.parse(exportOkRes.content[0].text) as {
      exported: boolean;
      documentsCount: number;
      relativePath: string;
    };
    assert.equal(okPayload.exported, true);
    assert.equal(okPayload.documentsCount, 3);
    assert.match(okPayload.relativePath, /^exports\/diabetes_corpus_.*\.jsonl$/);
  } finally {
    db.close();
    rmSync(tmpDir, { recursive: true, force: true });
  }
});
