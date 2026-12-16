import { Router } from "express";

import { getBavaCore } from "../core/runtime";
import type { BavaGuardSourceId } from "../gateway/bavaguard/BavaGuardFeedService";
import type {
  BavaGuardCategory,
  BavaGuardSeverity,
} from "../storage/database";

const router = Router();

const VALID_CATEGORIES = new Set<BavaGuardCategory>([
  "threats",
  "agents_tools",
  "models",
  "research_news",
]);

const VALID_SEVERITIES = new Set<BavaGuardSeverity>([
  "critical",
  "high",
  "medium",
  "low",
  "info",
]);

function parseCsvList(value: unknown): string[] | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  const list = value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return list.length > 0 ? list : undefined;
}

router.get("/sources", (_req, res) => {
  const core = getBavaCore();
  res.json({
    sources: core.bavaGuard.listSources(),
  });
});

router.get("/items", (req, res) => {
  const core = getBavaCore();
  const rawCategory =
    typeof req.query.category === "string" ? req.query.category.trim() : "";
  const category = VALID_CATEGORIES.has(rawCategory as BavaGuardCategory)
    ? (rawCategory as BavaGuardCategory)
    : undefined;

  const rawSeverity =
    typeof req.query.severity === "string" ? req.query.severity.trim() : "";
  const severity = VALID_SEVERITIES.has(rawSeverity as BavaGuardSeverity)
    ? (rawSeverity as BavaGuardSeverity)
    : undefined;

  const sourceIds = parseCsvList(req.query.sources);
  const windowDays =
    typeof req.query.windowDays === "string" && req.query.windowDays.trim()
      ? Number(req.query.windowDays)
      : undefined;
  const query = typeof req.query.q === "string" ? req.query.q.trim() : undefined;
  const limit =
    typeof req.query.limit === "string" && req.query.limit.trim()
      ? Number(req.query.limit)
      : 250;

  const items = core.bavaGuard.listStoredItems({
    category,
    sourceIds,
    severity,
    windowDays: Number.isFinite(windowDays) ? windowDays : undefined,
    query,
    limit: Number.isFinite(limit) ? limit : 250,
  });

  res.json({
    items,
    runs: core.bavaGuard.listRuns(10),
    totalStoredCount: core.database.getBavaGuardItemCount(),
  });
});

router.post("/refresh", async (req, res) => {
  const core = getBavaCore();
  const body = (req.body ?? {}) as {
    windowDays?: unknown;
    sourceIds?: unknown;
  };

  const windowDays =
    typeof body.windowDays === "number" && Number.isFinite(body.windowDays)
      ? body.windowDays
      : 7;

  const sourceIds = Array.isArray(body.sourceIds)
    ? body.sourceIds.filter(
        (id): id is BavaGuardSourceId => typeof id === "string" && id.trim().length > 0,
      )
    : undefined;

  try {
    const result = await core.bavaGuard.refreshDigest({
      windowDays,
      sourceIds,
    });
    res.json(result);
  } catch (error) {
    res.status(500).json({
      error:
        error instanceof Error
          ? error.message
          : "Failed to refresh BavaGuard digest.",
    });
  }
});

router.get("/export", (req, res) => {
  const core = getBavaCore();
  const format =
    typeof req.query.format === "string" && req.query.format.toLowerCase() === "json"
      ? "json"
      : "md";

  const rawCategory =
    typeof req.query.category === "string" ? req.query.category.trim() : "";
  const category = VALID_CATEGORIES.has(rawCategory as BavaGuardCategory)
    ? (rawCategory as BavaGuardCategory)
    : undefined;

  const sourceIds = parseCsvList(req.query.sources);
  const windowDays =
    typeof req.query.windowDays === "string" && req.query.windowDays.trim()
      ? Math.max(1, Math.min(Number(req.query.windowDays) || 7, 90))
      : 7;
  const query = typeof req.query.q === "string" ? req.query.q.trim() : undefined;

  const items = core.bavaGuard.listStoredItems({
    category,
    sourceIds,
    windowDays,
    query,
    limit: 500,
  });

  const dateStamp = new Date().toISOString().slice(0, 10);

  if (format === "json") {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="bavaguard-digest-${dateStamp}.json"`,
    );
    res.send(
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          windowDays,
          count: items.length,
          items,
        },
        null,
        2,
      ),
    );
    return;
  }

  const markdown = core.bavaGuard.formatDigestMarkdown(items, windowDays);
  res.setHeader("Content-Type", "text/markdown; charset=utf-8");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="bavaguard-digest-${dateStamp}.md"`,
  );
  res.send(markdown);
});

export default router;
