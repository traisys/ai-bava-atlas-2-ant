import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { BavaDatabase } from "../src/storage/database";
import { FileStore } from "../src/storage/fileStore";

test("FileStore preserves immutable raw artifacts and BavaDatabase indexes FTS5 search", async () => {
  const tempRoot = mkdtempSync(path.join(os.tmpdir(), "bava-atlas-storage-"));
  const fileStore = new FileStore(tempRoot);
  const db = new BavaDatabase(path.join(tempRoot, "bava-atlas.sqlite"));

  try {
    const task = db.createTask({
      module: "science",
      type: "experiment_001",
      query: "type 2 diabetes metformin",
      status: "running",
    });

    const rawHtml = Buffer.from(
      "<html><body><h1>Metformin in Type 2 Diabetes</h1><p>Clinical outcomes improved.</p></body></html>",
      "utf8",
    );

    const firstSave = await fileStore.saveRawArtifact("html", "html", rawHtml);
    assert.equal(firstSave.existed, false);
    assert.equal(firstSave.sha256.length, 64);

    // Saving identical bytes again must not overwrite and must detect deduplication
    const secondSave = await fileStore.saveRawArtifact("html", "html", rawHtml);
    assert.equal(secondSave.existed, true);
    assert.equal(secondSave.sha256, firstSave.sha256);

    const doc = db.createDocument({
      taskId: task.id,
      sourceModule: "science",
      url: "https://europepmc.org/article/MED/123456",
      doi: "10.1000/example.diabetes.001",
      title: "Metformin in Type 2 Diabetes Management",
      authors: ["Dr. Alice Novak", "Dr. Jan Svoboda"],
      license: "CC-BY-4.0",
      verificationStatus: "verified",
      summary: "Randomized review of glycemic control in type 2 diabetes.",
      sectionsCount: 2,
    });

    const extracted = await fileStore.saveExtractedDocument(
      doc.id,
      "# Metformin in Type 2 Diabetes\n\nClinical outcomes improved.",
      [
        {
          sectionId: "sec-1",
          title: "Abstract",
          level: 1,
          charCount: 42,
          estimatedTokens: 11,
          content: "Clinical outcomes improved in T2D patients.",
        },
      ],
    );

    db.addArtifact({
      documentId: doc.id,
      rawPath: firstSave.relativePath,
      extractedPath: extracted.markdownRelativePath,
      sectionsPath: extracted.sectionsRelativePath,
      mimeType: "text/html",
      sizeBytes: firstSave.sizeBytes,
      sha256: firstSave.sha256,
    });

    db.addVerification({
      documentId: doc.id,
      level: "L1",
      tool: "sha256-integrity",
      verdict: "passed",
    });

    db.indexDocumentContent({
      documentId: doc.id,
      title: doc.title,
      summary: doc.summary,
      content: "Clinical outcomes improved in type 2 diabetes patients receiving metformin.",
      doi: doc.doi,
      authors: ["Dr. Alice Novak", "Dr. Jan Svoboda"],
    });

    db.updateTask(task.id, { status: "completed", stats: { saved: 1 } });

    const hits = db.searchLocalDocuments("metformin diabetes", 10);
    assert.equal(hits.length, 1);
    assert.equal(hits[0].documentId, doc.id);
    assert.equal(hits[0].doi, "10.1000/example.diabetes.001");

    const stats = db.getStats();
    assert.equal(stats.tasksCount, 1);
    assert.equal(stats.documentsCount, 1);
    assert.equal(stats.artifactsCount, 1);
    assert.equal(stats.verificationsCount, 1);

    const readBack = await fileStore.readSafeFile(firstSave.relativePath);
    assert.equal(readBack.toString("utf8"), rawHtml.toString("utf8"));
  } finally {
    db.close();
    rmSync(tempRoot, { recursive: true, force: true });
  }
});
