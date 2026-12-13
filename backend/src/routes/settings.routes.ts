import { Router } from "express";

import { appConfig } from "../config/env";
import { getBavaCore } from "../core/runtime";
import { safeFetch, SsrfBlockedError } from "../security/ssrfGuard";
import type { ExternalApiAuthType } from "../storage/settingsStore";

const settingsRouter = Router();

settingsRouter.get("/", (_req, res) => {
  const core = getBavaCore();
  res.json({
    ...core.settings.getPublicSettings(),
    limits: {
      maxBrowserPages: appConfig.maxBrowserPages,
      browserTimeoutMs: appConfig.browserTimeoutMs,
      maxHttpResponseBytes: appConfig.maxHttpResponseBytes,
      maxDatasetDownloadBytes: appConfig.maxDatasetDownloadBytes,
      authEnabled: appConfig.apiToken.length > 0,
      storageDir: core.fileStore.rootDir,
    },
  });
});

settingsRouter.post("/ai-connector", (req, res) => {
  const core = getBavaCore();
  try {
    const updated = core.settings.updateAiConnector({
      url: typeof req.body?.url === "string" ? req.body.url : undefined,
      apiKey: typeof req.body?.apiKey === "string" ? req.body.apiKey : undefined,
      clearApiKey: Boolean(req.body?.clearApiKey),
      timeoutMs:
        typeof req.body?.timeoutMs === "number"
          ? req.body.timeoutMs
          : undefined,
    });
    res.json(updated);
  } catch (error) {
    res.status(400).json({
      error: "invalid_settings",
      message:
        error instanceof Error
          ? error.message
          : "Invalid AI Connector settings.",
    });
  }
});

settingsRouter.post("/huggingface", (req, res) => {
  const core = getBavaCore();
  const updated = core.settings.updateHuggingFace({
    token: typeof req.body?.token === "string" ? req.body.token : undefined,
    clearToken: Boolean(req.body?.clearToken),
    exportDir:
      typeof req.body?.exportDir === "string" ? req.body.exportDir : undefined,
  });
  res.json(updated);
});

settingsRouter.post("/huggingface/test", async (_req, res) => {
  const core = getBavaCore();
  const startedAt = Date.now();
  try {
    const items = await core.huggingFace.searchDatasets({
      query: "diabetes",
      limit: 1,
    });
    res.json({
      reachable: true,
      latencyMs: Date.now() - startedAt,
      message: `Hugging Face API OK (${items.length > 0 ? items[0].id : "connected"})`,
    });
  } catch (error) {
    res.status(502).json({
      reachable: false,
      latencyMs: Date.now() - startedAt,
      message:
        error instanceof Error
          ? error.message
          : "Unable to reach Hugging Face API.",
    });
  }
});

settingsRouter.post("/apis", (req, res) => {
  const core = getBavaCore();
  try {
    const authType: ExternalApiAuthType =
      req.body?.authType === "bearer" || req.body?.authType === "header"
        ? req.body.authType
        : "none";

    const saved = core.settings.saveExternalApi({
      id: typeof req.body?.id === "string" ? req.body.id : undefined,
      name: typeof req.body?.name === "string" ? req.body.name : "",
      baseUrl: typeof req.body?.baseUrl === "string" ? req.body.baseUrl : "",
      testPath: typeof req.body?.testPath === "string" ? req.body.testPath : "",
      authType,
      authHeaderName:
        typeof req.body?.authHeaderName === "string"
          ? req.body.authHeaderName
          : "X-API-Key",
      apiKey: typeof req.body?.apiKey === "string" ? req.body.apiKey : undefined,
      clearApiKey: Boolean(req.body?.clearApiKey),
    });

    res.json({
      connection: saved,
      settings: core.settings.getPublicSettings(),
    });
  } catch (error) {
    res.status(400).json({
      error: "invalid_api_connection",
      message:
        error instanceof Error
          ? error.message
          : "Invalid API connection parameters.",
    });
  }
});

settingsRouter.delete("/apis/:id", (req, res) => {
  const core = getBavaCore();
  const deleted = core.settings.deleteExternalApi(req.params.id);
  if (!deleted) {
    res.status(404).json({
      error: "not_found",
      message: "API connection not found.",
    });
    return;
  }

  res.json({
    deleted: true,
    settings: core.settings.getPublicSettings(),
  });
});

settingsRouter.post("/apis/:id/test", async (req, res) => {
  const core = getBavaCore();
  const conn = core.settings.getExternalApiById(req.params.id);
  if (!conn) {
    res.status(404).json({
      error: "not_found",
      message: "API connection not found.",
    });
    return;
  }

  const targetUrl = conn.testPath
    ? new URL(conn.testPath, `${conn.baseUrl}/`).toString()
    : conn.baseUrl;

  const headers: Record<string, string> = {
    Accept: "application/json, text/plain;q=0.9, */*;q=0.8",
  };
  if (conn.authType === "bearer" && conn.apiKey) {
    headers.Authorization = `Bearer ${conn.apiKey}`;
  } else if (conn.authType === "header" && conn.apiKey) {
    headers[conn.authHeaderName || "X-API-Key"] = conn.apiKey;
  }

  const startedAt = Date.now();
  try {
    const result = await safeFetch(targetUrl, {
      method: "GET",
      headers,
      timeoutMs: 12_000,
      maxBytes: 256 * 1024,
    });

    const ok = result.status >= 200 && result.status < 400;
    res.status(ok ? 200 : 502).json({
      reachable: ok,
      status: result.status,
      latencyMs: Date.now() - startedAt,
      message: ok
        ? `Connected (HTTP ${result.status})`
        : `Endpoint returned HTTP ${result.status}`,
    });
  } catch (error) {
    const status = error instanceof SsrfBlockedError ? 400 : 502;
    res.status(status).json({
      reachable: false,
      latencyMs: Date.now() - startedAt,
      message:
        error instanceof Error ? error.message : "Connection test failed.",
    });
  }
});

export default settingsRouter;
