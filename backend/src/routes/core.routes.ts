import { Router } from "express";

import type { AcquireMode } from "../acquisition/UniversalAcquisitionService";
import { appConfig } from "../config/env";
import { getBavaCore } from "../core/runtime";
import type { LinkCandidate } from "../gateway/ai/AiConnectorClient";
import { markdownToCleanText } from "../processing";
import { SsrfBlockedError } from "../security/ssrfGuard";
import { getBrowserPoolStats } from "../services/BrowserService";
import type { DocumentSection } from "../storage/fileStore";

const coreRouter = Router();

coreRouter.get("/status", (_req, res) => {
  const core = getBavaCore();
  const storageStats = core.database.getStats();

  res.json({
    service: "BavaAtlas Core",
    authEnabled: appConfig.apiToken.length > 0,
    browserPool: getBrowserPoolStats(),
    aiConnector: {
      configured: core.aiConnector.isConfigured(),
    },
    storage: storageStats,
  });
});

coreRouter.post("/ai/test", async (_req, res) => {
  const core = getBavaCore();
  const result = await core.aiConnector.checkConnection();
  res.status(result.reachable ? 200 : 503).json(result);
});

coreRouter.post("/acquire", async (req, res) => {
  const rawUrl = typeof req.body?.url === "string" ? req.body.url.trim() : "";
  const modeRaw = req.body?.mode;
  const mode: AcquireMode =
    modeRaw === "http" || modeRaw === "browser" ? modeRaw : "auto";

  if (!rawUrl) {
    res.status(400).json({
      error: "invalid_request",
      message: "Please provide a valid http:// or https:// URL.",
    });
    return;
  }

  const core = getBavaCore();
  try {
    const result = await core.acquisition.acquireUrl({
      url: rawUrl,
      mode,
      sourceModule: "universal",
    });

    res.json(result);
  } catch (error) {
    if (error instanceof SsrfBlockedError) {
      res.status(400).json({
        error: "ssrf_blocked",
        message: error.message,
      });
      return;
    }

    res.status(500).json({
      error: "acquire_failed",
      message:
        error instanceof Error ? error.message : "Failed to acquire URL.",
    });
  }
});

coreRouter.post("/documents/:id/ai-process", async (req, res) => {
  const documentId = req.params.id;
  const goal =
    typeof req.body?.goal === "string" && req.body.goal.trim()
      ? req.body.goal.trim()
      : "Summarize the document, extract key facts, and identify main topics.";

  const core = getBavaCore();
  const doc = core.database.getDocumentById(documentId);
  if (!doc) {
    res.status(404).json({
      error: "not_found",
      message: "Document not found.",
    });
    return;
  }

  const artifacts = core.database.listDocumentArtifacts(documentId);
  const extractedPath = artifacts[0]?.extractedPath;
  if (!extractedPath) {
    res.status(400).json({
      error: "no_extracted_text",
      message: "Document has no extracted text available.",
    });
    return;
  }

  try {
    const markdown = (await core.fileStore.readSafeFile(extractedPath)).toString(
      "utf8",
    );
    const processed = await core.aiConnector.processRawContent(goal, markdown);

    core.database.updateDocumentSummary(documentId, processed.summary);
    core.database.addVerification({
      documentId,
      level: "L4",
      tool: "external-ai-connector",
      verdict: "processed",
      details: {
        goal,
        relevanceScore: processed.relevanceScore,
        topics: processed.topics,
      },
    });

    res.json(processed);
  } catch (error) {
    res.status(502).json({
      error: "ai_processing_failed",
      message:
        error instanceof Error ? error.message : "AI Connector request failed.",
    });
  }
});

coreRouter.post("/ai/triage-links", async (req, res) => {
  const goal =
    typeof req.body?.goal === "string" && req.body.goal.trim()
      ? req.body.goal.trim()
      : "Select the most informative links relevant for research or dataset building.";

  const rawLinks = Array.isArray(req.body?.links) ? req.body.links : [];
  const candidates: LinkCandidate[] = rawLinks
    .filter(
      (item: unknown): item is Record<string, unknown> =>
        Boolean(item) && typeof item === "object" && typeof (item as Record<string, unknown>).url === "string",
    )
    .slice(0, 40)
    .map((item: Record<string, unknown>) => ({
      url: String(item.url),
      title: typeof item.title === "string" ? item.title : undefined,
      description:
        typeof item.description === "string" ? item.description : undefined,
    }));

  if (candidates.length === 0) {
    res.status(400).json({
      error: "invalid_request",
      message: "Provide at least one link to triage.",
    });
    return;
  }

  const core = getBavaCore();
  try {
    const decisions = await core.aiConnector.triageLinks(goal, candidates);
    res.json({ total: decisions.length, decisions });
  } catch (error) {
    res.status(502).json({
      error: "ai_triage_failed",
      message:
        error instanceof Error ? error.message : "AI triage request failed.",
    });
  }
});

coreRouter.get("/documents", (req, res) => {
  const query = typeof req.query.q === "string" ? req.query.q.trim() : "";
  const limitRaw =
    typeof req.query.limit === "string"
      ? Number.parseInt(req.query.limit, 10)
      : 50;
  const limit = Number.isFinite(limitRaw)
    ? Math.max(1, Math.min(100, limitRaw))
    : 50;

  const core = getBavaCore();

  if (query) {
    const hits = core.database.searchLocalDocuments(query, limit);
    res.json({
      mode: "fts",
      query,
      total: hits.length,
      items: hits,
    });
    return;
  }

  const docs = core.database.listDocuments(limit);
  res.json({
    mode: "recent",
    query: "",
    total: docs.length,
    items: docs.map((doc) => ({
      documentId: doc.id,
      title: doc.title,
      url: doc.url,
      doi: doc.doi,
      sourceModule: doc.sourceModule,
      verificationStatus: doc.verificationStatus,
      snippet: doc.summary ?? "",
      createdAt: doc.createdAt,
      sectionsCount: doc.sectionsCount,
    })),
  });
});

coreRouter.get("/documents/:id", async (req, res) => {
  const documentId = req.params.id;
  const core = getBavaCore();
  const doc = core.database.getDocumentById(documentId);

  if (!doc) {
    res.status(404).json({
      error: "not_found",
      message: "Document not found.",
    });
    return;
  }

  const artifacts = core.database.listDocumentArtifacts(documentId);
  const verifications = core.database.listDocumentVerifications(documentId);
  const primaryArtifact = artifacts[0] ?? null;

  let markdown = "";
  let sections: DocumentSection[] = [];

  if (primaryArtifact?.extractedPath) {
    try {
      markdown = (
        await core.fileStore.readSafeFile(primaryArtifact.extractedPath)
      ).toString("utf8");
    } catch {
      markdown = "";
    }
  }

  if (primaryArtifact?.sectionsPath) {
    try {
      const rawSections = (
        await core.fileStore.readSafeFile(primaryArtifact.sectionsPath)
      ).toString("utf8");
      sections = JSON.parse(rawSections) as DocumentSection[];
    } catch {
      sections = [];
    }
  }

  res.json({
    document: doc,
    artifact: primaryArtifact,
    verifications,
    cleanText: markdownToCleanText(markdown),
    markdown,
    sections,
  });
});

coreRouter.get("/search", (req, res) => {
  const query = typeof req.query.q === "string" ? req.query.q : "";
  const limitRaw =
    typeof req.query.limit === "string"
      ? Number.parseInt(req.query.limit, 10)
      : 20;
  const limit = Number.isFinite(limitRaw)
    ? Math.max(1, Math.min(100, limitRaw))
    : 20;

  const core = getBavaCore();
  const hits = core.database.searchLocalDocuments(query, limit);

  res.json({
    query,
    total: hits.length,
    items: hits,
  });
});

coreRouter.get("/tasks", (_req, res) => {
  const core = getBavaCore();
  const tasks = core.database.listTasks(50);

  res.json({
    total: tasks.length,
    items: tasks,
  });
});

coreRouter.get("/guardrails", (_req, res) => {
  const core = getBavaCore();
  const pendingApprovals = core.guardrails.listPendingApprovals();

  res.json({
    limits: core.guardrails.getLimits(),
    pendingCount: pendingApprovals.length,
    mcp: {
      httpEndpoint: "/mcp",
      protocolVersion: "2025-03-26",
      tools: [
        "search_local",
        "search_scientific",
        "fetch_and_extract",
        "verify_source",
        "get_document_outline",
        "get_document_section",
        "export_dataset",
      ],
    },
  });
});

coreRouter.get("/approvals", (_req, res) => {
  const core = getBavaCore();
  const items = core.guardrails.listPendingApprovals();

  res.json({
    total: items.length,
    items,
  });
});

coreRouter.post("/approvals/:taskId/approve", (req, res) => {
  const core = getBavaCore();
  const note =
    typeof req.body?.note === "string" ? req.body.note.trim() : undefined;
  const result = core.guardrails.approveTask(req.params.taskId, note);

  if (!result.ok) {
    res.status(400).json({
      error: "approval_failed",
      message: result.error,
    });
    return;
  }

  res.json({
    approved: true,
    task: result.task,
  });
});

coreRouter.post("/approvals/:taskId/reject", (req, res) => {
  const core = getBavaCore();
  const reason =
    typeof req.body?.reason === "string" ? req.body.reason.trim() : undefined;
  const result = core.guardrails.rejectTask(req.params.taskId, reason);

  if (!result.ok) {
    res.status(400).json({
      error: "rejection_failed",
      message: result.error,
    });
    return;
  }

  res.json({
    rejected: true,
    task: result.task,
  });
});

export default coreRouter;
