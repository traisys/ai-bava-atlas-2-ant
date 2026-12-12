import { Router } from "express";

import { getBavaCore } from "../core/runtime";
import { ApiHttpError } from "../gateway/api/ApiGatewayClient";
import type { HfSortField } from "../gateway/huggingface/HuggingFaceService";

const huggingFaceRouter = Router();

huggingFaceRouter.get("/datasets", async (req, res) => {
  const query = typeof req.query.q === "string" ? req.query.q : "";
  const sortRaw = typeof req.query.sort === "string" ? req.query.sort : "downloads";
  const sort: HfSortField =
    sortRaw === "likes" || sortRaw === "lastModified" ? sortRaw : "downloads";
  const limitRaw =
    typeof req.query.limit === "string"
      ? Number.parseInt(req.query.limit, 10)
      : 20;
  const limit = Number.isFinite(limitRaw)
    ? Math.max(1, Math.min(50, limitRaw))
    : 20;

  const core = getBavaCore();
  try {
    const items = await core.huggingFace.searchDatasets({ query, sort, limit });
    res.json({
      query,
      sort,
      total: items.length,
      items,
    });
  } catch (error) {
    const status = error instanceof ApiHttpError ? error.status : 502;
    res.status(status).json({
      error: "hf_search_failed",
      message:
        error instanceof Error
          ? error.message
          : "Hugging Face dataset search failed.",
    });
  }
});

huggingFaceRouter.get("/dataset", async (req, res) => {
  const repoId = typeof req.query.id === "string" ? req.query.id.trim() : "";
  if (!repoId) {
    res.status(400).json({
      error: "invalid_request",
      message: "Query parameter 'id' (dataset repo ID) is required.",
    });
    return;
  }

  const core = getBavaCore();
  try {
    const detail = await core.huggingFace.getDatasetDetail(repoId);
    res.json(detail);
  } catch (error) {
    const status = error instanceof ApiHttpError ? error.status : 400;
    res.status(status).json({
      error: "hf_detail_failed",
      message:
        error instanceof Error
          ? error.message
          : "Unable to load Hugging Face dataset details.",
    });
  }
});

huggingFaceRouter.post("/triage", async (req, res) => {
  const goal =
    typeof req.body?.goal === "string" && req.body.goal.trim()
      ? req.body.goal.trim()
      : "Select the highest-quality, well-maintained datasets best suited for model training.";

  const datasets = Array.isArray(req.body?.datasets) ? req.body.datasets : [];
  const candidates = datasets
    .filter(
      (item: unknown): item is Record<string, unknown> =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof (item as Record<string, unknown>).url === "string",
    )
    .slice(0, 30)
    .map((item: Record<string, unknown>) => ({
      url: String(item.url),
      title: typeof item.id === "string" ? item.id : String(item.url),
      description: [
        typeof item.license === "string" ? `License: ${item.license}` : "",
        typeof item.downloads === "number" ? `Downloads: ${item.downloads}` : "",
        typeof item.description === "string" ? item.description : "",
      ]
        .filter(Boolean)
        .join(" | "),
    }));

  if (candidates.length === 0) {
    res.status(400).json({
      error: "invalid_request",
      message: "Provide at least one dataset candidate to triage.",
    });
    return;
  }

  const core = getBavaCore();
  try {
    const decisions = await core.aiConnector.triageLinks(goal, candidates);
    res.json({ total: decisions.length, decisions });
  } catch (error) {
    res.status(502).json({
      error: "hf_triage_failed",
      message:
        error instanceof Error ? error.message : "AI Connector triage failed.",
    });
  }
});

huggingFaceRouter.post("/download", async (req, res) => {
  const repoId =
    typeof req.body?.repoId === "string" ? req.body.repoId.trim() : "";
  const filePath =
    typeof req.body?.filePath === "string" ? req.body.filePath.trim() : "";

  if (!repoId || !filePath) {
    res.status(400).json({
      error: "invalid_request",
      message: "Both 'repoId' and 'filePath' are required.",
    });
    return;
  }

  const core = getBavaCore();
  try {
    const result = await core.huggingFace.downloadDatasetFile({
      repoId,
      filePath,
    });
    res.json(result);
  } catch (error) {
    const status = error instanceof ApiHttpError ? error.status : 500;
    res.status(status).json({
      error: "hf_download_failed",
      message:
        error instanceof Error
          ? error.message
          : "Failed to download dataset file.",
    });
  }
});

export default huggingFaceRouter;
