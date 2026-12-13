import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeWebReadableStream } from "node:stream/web";
import type { Archiver, ArchiverOptions } from "archiver";
import { Router } from "express";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const createArchive = require("archiver") as (
  format: "zip",
  options?: ArchiverOptions,
) => Archiver;

import { getBavaCore } from "../core/runtime";
import { ApiHttpError } from "../gateway/api/ApiGatewayClient";
import {
  sanitizeDatasetFolderName,
  validateHfFilePath,
  validateHfRepoId,
  type HfSortField,
} from "../gateway/huggingface/HuggingFaceService";
import { safeFetchStream } from "../security/ssrfGuard";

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

huggingFaceRouter.get("/preview", async (req, res) => {
  const repoId = typeof req.query.id === "string" ? req.query.id.trim() : "";
  if (!repoId) {
    res.status(400).json({
      error: "invalid_request",
      message: "Query parameter 'id' is required.",
    });
    return;
  }

  const core = getBavaCore();
  try {
    const preview = await core.huggingFace.getDatasetPreview(repoId);
    res.json(preview);
  } catch (error) {
    res.status(502).json({
      error: "hf_preview_failed",
      message:
        error instanceof Error
          ? error.message
          : "Dataset preview is unavailable.",
    });
  }
});

huggingFaceRouter.post("/download-bundle", async (req, res) => {
  const repoId =
    typeof req.body?.repoId === "string" ? req.body.repoId.trim() : "";
  const filePaths = Array.isArray(req.body?.filePaths)
    ? req.body.filePaths.filter((item: unknown): item is string => typeof item === "string")
    : undefined;

  if (!repoId) {
    res.status(400).json({
      error: "invalid_request",
      message: "Field 'repoId' is required.",
    });
    return;
  }

  const core = getBavaCore();
  try {
    const result = await core.huggingFace.downloadDatasetBundle({
      repoId,
      filePaths,
    });
    res.json(result);
  } catch (error) {
    const status = error instanceof ApiHttpError ? error.status : 500;
    res.status(status).json({
      error: "hf_bundle_download_failed",
      message:
        error instanceof Error
          ? error.message
          : "Failed to download dataset bundle.",
    });
  }
});

huggingFaceRouter.get("/stream-file", async (req, res) => {
  const rawRepoId =
    typeof req.query.repoId === "string" ? req.query.repoId : "";
  const rawFilePath =
    typeof req.query.filePath === "string" ? req.query.filePath : "";

  let repoId: string;
  let filePath: string;
  try {
    repoId = validateHfRepoId(rawRepoId);
    filePath = validateHfFilePath(rawFilePath);
  } catch (error) {
    res.status(400).json({
      error: "invalid_request",
      message: error instanceof Error ? error.message : "Invalid parameters.",
    });
    return;
  }

  const core = getBavaCore();
  const token = core.settings.getHuggingFaceToken().trim();
  const headers: Record<string, string> = {
    "User-Agent": "BavaAtlas/0.1 (+personal-research-engine)",
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const encodedPath = filePath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  const sourceUrl = `https://huggingface.co/datasets/${repoId}/resolve/main/${encodedPath}`;
  const filePart = filePath.split("/").pop() || "dataset.bin";
  const friendlyName = `${sanitizeDatasetFolderName(repoId)}__${filePart.replace(/[^a-zA-Z0-9._-]/g, "_")}`;

  const abortController = new AbortController();
  res.on("close", () => {
    if (!res.writableEnded) {
      abortController.abort();
    }
  });

  try {
    const remote = await safeFetchStream(sourceUrl, {
      headers,
      signal: abortController.signal,
    });

    res.setHeader("Content-Type", remote.contentType);
    if (remote.contentLength) {
      res.setHeader("Content-Length", remote.contentLength);
    }
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${friendlyName}"`,
    );

    const nodeStream = Readable.fromWeb(
      remote.body as unknown as NodeWebReadableStream,
    );
    await pipeline(nodeStream, res);
  } catch (error) {
    if (!res.headersSent) {
      const msg = error instanceof Error ? error.message : "Failed to stream file.";
      const isAuthErr = msg.includes("HTTP 401") || msg.includes("HTTP 403");
      res.status(isAuthErr ? 403 : 502).json({
        error: isAuthErr ? "hf_gated_or_unauthorized" : "hf_stream_failed",
        message: isAuthErr
          ? "Access denied by Hugging Face (HTTP 401/403). This dataset is gated — accept its terms on huggingface.co and add your free HF_TOKEN in ⚙ Settings."
          : msg,
      });
    } else if (!res.writableEnded) {
      res.end();
    }
  }
});

huggingFaceRouter.get("/stream-bundle", async (req, res) => {
  const rawRepoId =
    typeof req.query.repoId === "string" ? req.query.repoId : "";

  let repoId: string;
  try {
    repoId = validateHfRepoId(rawRepoId);
  } catch (error) {
    res.status(400).json({
      error: "invalid_request",
      message: error instanceof Error ? error.message : "Invalid repoId.",
    });
    return;
  }

  const core = getBavaCore();
  const abortController = new AbortController();
  let cancelled = false;

  res.on("close", () => {
    if (!res.writableEnded) {
      cancelled = true;
      abortController.abort();
    }
  });

  try {
    const detail = await core.huggingFace.getDatasetDetail(repoId);
    const dataFiles = detail.files.filter((f) => f.isDataFile);
    if (dataFiles.length === 0) {
      res.status(400).json({
        error: "no_data_files",
        message: "No training data files found in this dataset.",
      });
      return;
    }

    const token = core.settings.getHuggingFaceToken().trim();
    if (detail.gated && !token) {
      res.status(403).json({
        error: "hf_gated_requires_token",
        message: `Dataset "${repoId}" is Gated on Hugging Face. Accept its license on huggingface.co and add your free HF_TOKEN in ⚙ Settings → External APIs.`,
      });
      return;
    }

    const headers: Record<string, string> = {
      "User-Agent": "BavaAtlas/0.1 (+personal-research-engine)",
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    // Pre-flight open the FIRST file BEFORE sending ZIP headers so 401/403/404
    // errors are returned cleanly as JSON instead of breaking the stream.
    const firstFile = dataFiles[0];
    const firstEncoded = firstFile.path
      .split("/")
      .map((segment) => encodeURIComponent(segment))
      .join("/");
    const firstUrl = `https://huggingface.co/datasets/${repoId}/resolve/main/${firstEncoded}`;
    const firstRemote = await safeFetchStream(firstUrl, {
      headers,
      signal: abortController.signal,
    });

    const folderName = sanitizeDatasetFolderName(repoId);
    const zipFilename = `${folderName}.zip`;
    res.setHeader("Content-Type", "application/zip");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${zipFilename}"`,
    );

    // store: true -> zero-CPU instant ZIP packaging (parquet/gz are already compressed)
    const archive = createArchive("zip", { store: true });
    archive.on("error", () => {
      if (!res.writableEnded) {
        res.end();
      }
    });
    archive.pipe(res);

    const manifestJson = JSON.stringify(
      {
        repoId,
        source: "huggingface",
        url: detail.url,
        author: detail.author,
        license: detail.license ?? "unspecified",
        revisionSha: detail.sha,
        downloadedAt: new Date().toISOString(),
        files: dataFiles.map((f) => ({ path: f.path, size: f.size })),
      },
      null,
      2,
    );
    archive.append(manifestJson, { name: `${folderName}/DATASET_INFO.json` });

    if (detail.readme) {
      archive.append(detail.readme, { name: `${folderName}/README.md` });
    }

    // Append already-opened first file
    const firstStream = Readable.fromWeb(
      firstRemote.body as unknown as NodeWebReadableStream,
    );
    archive.append(firstStream, { name: `${folderName}/${firstFile.path}` });
    await new Promise<void>((resolve, reject) => {
      firstStream.once("end", resolve);
      firstStream.once("close", resolve);
      firstStream.once("error", reject);
    });

    // Stream remaining data files
    for (let i = 1; i < dataFiles.length; i += 1) {
      if (cancelled) {
        break;
      }

      const file = dataFiles[i];
      const encodedPath = file.path
        .split("/")
        .map((segment) => encodeURIComponent(segment))
        .join("/");
      const sourceUrl = `https://huggingface.co/datasets/${repoId}/resolve/main/${encodedPath}`;
      const remote = await safeFetchStream(sourceUrl, {
        headers,
        signal: abortController.signal,
      });

      const nodeStream = Readable.fromWeb(
        remote.body as unknown as NodeWebReadableStream,
      );
      archive.append(nodeStream, { name: `${folderName}/${file.path}` });
      await new Promise<void>((resolve, reject) => {
        nodeStream.once("end", resolve);
        nodeStream.once("close", resolve);
        nodeStream.once("error", reject);
      });
    }

    if (!cancelled) {
      await archive.finalize();
    } else {
      archive.abort();
    }
  } catch (error) {
    if (!res.headersSent) {
      const msg =
        error instanceof Error
          ? error.message
          : "Failed to stream dataset archive.";
      const isAuthErr = msg.includes("HTTP 401") || msg.includes("HTTP 403");
      res.status(isAuthErr ? 403 : 502).json({
        error: isAuthErr ? "hf_gated_or_unauthorized" : "hf_bundle_stream_failed",
        message: isAuthErr
          ? "Access denied by Hugging Face (HTTP 401/403). This dataset is gated — accept its license on huggingface.co and add your free HF_TOKEN in ⚙ Settings."
          : msg,
      });
    } else if (!res.writableEnded) {
      res.end();
    }
  }
});

export default huggingFaceRouter;
