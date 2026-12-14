import type { Archiver, ArchiverOptions } from "archiver";
import { Router } from "express";

import { getBavaCore } from "../core/runtime";
import type {
  ScienceArticleItem,
  SciencePortalSource,
} from "../gateway/science/ScienceService";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const createArchive = require("archiver") as (
  format: "zip",
  options?: ArchiverOptions,
) => Archiver;

const scienceRouter = Router();

function makeArticleSlug(index: number, pubYear: string, title: string): string {
  const num = String(index + 1).padStart(2, "0");
  const year = pubYear.replace(/[^0-9]/g, "").slice(0, 4) || "nd";
  const slug = title
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 56);
  return `${num}_${year}_${slug || "article"}`;
}

scienceRouter.get("/search", async (req, res) => {
  const sourceRaw = typeof req.query.source === "string" ? req.query.source : "europepmc";
  const source: SciencePortalSource =
    sourceRaw === "pubmed" ||
    sourceRaw === "clinicaltrials" ||
    sourceRaw === "openalex"
      ? sourceRaw
      : "europepmc";
  const query = typeof req.query.q === "string" ? req.query.q.trim() : "";
  const openAccessOnly = req.query.oa !== "0";
  const fromYearRaw =
    typeof req.query.fromYear === "string"
      ? Number.parseInt(req.query.fromYear, 10)
      : undefined;
  const journal =
    typeof req.query.journal === "string" ? req.query.journal.trim() : "";
  const limitRaw =
    typeof req.query.limit === "string"
      ? Number.parseInt(req.query.limit, 10)
      : 20;
  const limit = Number.isFinite(limitRaw)
    ? Math.max(1, Math.min(50, limitRaw))
    : 20;

  if (!query) {
    res.status(400).json({
      error: "invalid_request",
      message: "Please enter a medical or scientific search query.",
    });
    return;
  }

  const core = getBavaCore();
  try {
    const result = await core.science.searchArticles({
      source,
      query,
      openAccessOnly,
      fromYear: Number.isFinite(fromYearRaw) ? fromYearRaw : undefined,
      journal: journal || undefined,
      limit,
    });
    res.json(result);
  } catch (error) {
    const rawMsg =
      error instanceof Error ? error.message : "Science search request failed.";
    const friendlyMsg =
      rawMsg.toLowerCase().includes("aborted")
        ? `Portal "${source}" timed out. Try a broader query or switch to another portal.`
        : rawMsg;
    res.status(502).json({
      error: "science_search_failed",
      message: friendlyMsg,
    });
  }
});

scienceRouter.post("/verify", async (req, res) => {
  const dois = Array.isArray(req.body?.dois)
    ? req.body.dois
        .filter((item: unknown): item is string => typeof item === "string")
        .slice(0, 30)
    : [];

  if (dois.length === 0) {
    res.status(400).json({
      error: "invalid_request",
      message: "Provide at least one DOI to verify.",
    });
    return;
  }

  const core = getBavaCore();
  const results = [];

  // Process in small batches of 4 to stay polite to OpenAlex & Crossref APIs
  for (let i = 0; i < dois.length; i += 4) {
    const batch = dois.slice(i, i + 4);
    const batchRes = await Promise.all(
      batch.map((doi: string) => core.science.verifyArticleDoi(doi)),
    );
    results.push(...batchRes);
  }

  res.json({ total: results.length, items: results });
});

scienceRouter.post("/triage", async (req, res) => {
  const goal =
    typeof req.body?.goal === "string" && req.body.goal.trim()
      ? req.body.goal.trim()
      : "Select the highest-quality, clinically relevant peer-reviewed articles for medical AI training.";

  const articles = Array.isArray(req.body?.articles) ? req.body.articles : [];
  const candidates = articles
    .filter(
      (item: unknown): item is Record<string, unknown> =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof (item as Record<string, unknown>).url === "string",
    )
    .slice(0, 30)
    .map((item: Record<string, unknown>) => ({
      url: String(item.url),
      title: typeof item.title === "string" ? item.title : String(item.url),
      description: [
        typeof item.journal === "string" ? item.journal : "",
        typeof item.pubYear === "string" ? item.pubYear : "",
        typeof item.abstract === "string" ? item.abstract.slice(0, 320) : "",
      ]
        .filter(Boolean)
        .join(" | "),
    }));

  if (candidates.length === 0) {
    res.status(400).json({
      error: "invalid_request",
      message: "Provide at least one article candidate to triage.",
    });
    return;
  }

  const core = getBavaCore();
  try {
    const decisions = await core.aiConnector.triageLinks(goal, candidates);
    res.json({ total: decisions.length, decisions });
  } catch (error) {
    res.status(502).json({
      error: "science_triage_failed",
      message:
        error instanceof Error ? error.message : "AI Connector triage failed.",
    });
  }
});

scienceRouter.post("/export-zip", async (req, res) => {
  const rawArticles = Array.isArray(req.body?.articles)
    ? (req.body.articles as ScienceArticleItem[])
    : [];
  const queryLabel =
    typeof req.body?.query === "string" && req.body.query.trim()
      ? req.body.query.trim()
      : "medical_corpus";
  const skipRetracted = req.body?.skipRetracted !== false;

  if (rawArticles.length === 0 || rawArticles.length > 30) {
    res.status(400).json({
      error: "invalid_request",
      message: "Select between 1 and 30 articles per corpus export.",
    });
    return;
  }

  const core = getBavaCore();
  const approvedTaskId =
    typeof req.body?.approvedTaskId === "string"
      ? req.body.approvedTaskId.trim()
      : undefined;

  const guardrail = core.guardrails.evaluateBulkOperation({
    module: "science",
    operationType: "export_corpus_zip",
    summary: `Export ${rawArticles.length} scientific articles (${queryLabel})`,
    estimatedItems: rawArticles.length,
    approvedTaskId,
    params: { count: rawArticles.length, query: queryLabel, skipRetracted },
  });

  if (guardrail.decision === "blocked") {
    res.status(400).json({
      error: "guardrail_blocked",
      message: guardrail.reason,
      limits: guardrail.limits,
    });
    return;
  }

  if (guardrail.decision === "awaiting_approval") {
    res.status(202).json({
      status: "awaiting_approval",
      taskId: guardrail.taskId,
      reason: guardrail.reason,
      estimatedItems: guardrail.estimatedItems,
      limits: guardrail.limits,
    });
    return;
  }

  const task = guardrail.taskId
    ? (core.database.getTaskById(guardrail.taskId) ??
        core.database.createTask({
          module: "science",
          type: "export_corpus_zip",
          query: queryLabel,
          params: { count: rawArticles.length, skipRetracted },
          status: "running",
        }))
    : core.database.createTask({
        module: "science",
        type: "export_corpus_zip",
        query: queryLabel,
        params: { count: rawArticles.length, skipRetracted },
        status: "running",
      });

  const startedAt = Date.now();
  try {
    const collected = [];
    const skippedRetracted: Array<{ title: string; doi: string | null }> = [];

    for (const article of rawArticles) {
      const item = await core.science.collectArticle(article, task.id);
      if (skipRetracted && item.verification?.isRetracted) {
        skippedRetracted.push({ title: article.title, doi: article.doi });
        continue;
      }
      collected.push(item);
    }

    const safeLabel = queryLabel
      .replace(/[^a-zA-Z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 40) || "science_corpus";
    const zipName = `bava_science_${safeLabel}.zip`;

    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", `attachment; filename="${zipName}"`);

    const archive = createArchive("zip", { zlib: { level: 6 } });
    archive.on("error", () => {
      if (!res.writableEnded) {
        res.end();
      }
    });
    archive.pipe(res);

    const indexEntries: Array<Record<string, unknown>> = [];
    const jsonlLines: string[] = [];

    for (let i = 0; i < collected.length; i += 1) {
      const item = collected[i];
      const baseSlug = makeArticleSlug(
        i,
        item.article.pubYear,
        item.article.title,
      );

      archive.append(item.cleanText, { name: `articles/${baseSlug}.txt` });
      archive.append(item.markdown, { name: `articles/${baseSlug}.md` });

      const provenance = {
        documentId: item.document.id,
        file: `articles/${baseSlug}.txt`,
        title: item.article.title,
        authors: item.article.authors,
        journal: item.article.journal,
        pubYear: item.article.pubYear,
        doi: item.article.doi,
        pmcid: item.article.pmcid,
        pmid: item.article.pmid,
        url: item.article.url,
        license: item.document.license,
        verificationStatus: item.document.verificationStatus,
        fullTextFetched: item.fullTextFetched,
        sha256: item.sha256,
        retrievedAt: item.document.createdAt,
      };

      indexEntries.push(provenance);
      jsonlLines.push(
        JSON.stringify({
          ...provenance,
          text: item.cleanText,
          sections: item.sections.map((s) => ({
            title: s.title,
            text: s.content,
          })),
        }),
      );
    }

    const indexPayload = {
      corpus: queryLabel,
      generatedAt: new Date().toISOString(),
      source: "Europe PMC / PubMed Central / PubMed + OpenAlex / Crossref",
      totalRequested: rawArticles.length,
      totalExported: collected.length,
      skippedRetracted,
      articles: indexEntries,
    };

    archive.append(JSON.stringify(indexPayload, null, 2), {
      name: "INDEX.json",
    });
    archive.append(jsonlLines.join("\n"), {
      name: "corpus.jsonl",
    });

    const durationMs = Date.now() - startedAt;
    core.database.updateTask(task.id, {
      status: "completed",
      stats: {
        totalRequested: rawArticles.length,
        totalExported: collected.length,
        skippedRetracted: skippedRetracted.length,
        durationMs,
      },
    });

    await core.fileStore.saveTaskTrace(task.id, {
      taskId: task.id,
      module: "science",
      query: queryLabel,
      totalRequested: rawArticles.length,
      totalExported: collected.length,
      skippedRetracted,
      durationMs,
      completedAt: new Date().toISOString(),
    });

    await archive.finalize();
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Corpus export failed.";
    core.database.updateTask(task.id, {
      status: "failed",
      error: message,
    });

    if (!res.headersSent) {
      res.status(502).json({
        error: "science_export_failed",
        message,
      });
    } else if (!res.writableEnded) {
      res.end();
    }
  }
});

export default scienceRouter;
