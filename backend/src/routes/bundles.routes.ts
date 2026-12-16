import { Router } from "express";

import type {
  AcquireMode,
} from "../acquisition/UniversalAcquisitionService";
import type { BundleSourceInput } from "../acquisition/ResearchBundleService";
import { getBavaCore } from "../core/runtime";

const router = Router();

router.get("/", (req, res) => {
  const core = getBavaCore();
  const moduleName =
    typeof req.query.module === "string" && req.query.module.trim()
      ? req.query.module.trim()
      : undefined;
  const limit =
    typeof req.query.limit === "string" && req.query.limit.trim()
      ? Number(req.query.limit)
      : 20;

  res.json({
    bundles: core.bundles.listBundles(
      moduleName,
      Number.isFinite(limit) ? limit : 20,
    ),
  });
});

router.get("/:id", (req, res) => {
  const core = getBavaCore();
  const bundle = core.bundles.getBundle(req.params.id);
  if (!bundle) {
    res.status(404).json({ error: "Research bundle not found." });
    return;
  }
  res.json({ bundle });
});

router.post("/build", async (req, res) => {
  const core = getBavaCore();
  const body = (req.body ?? {}) as {
    module?: unknown;
    title?: unknown;
    topic?: unknown;
    items?: unknown;
    fetchFullPages?: unknown;
    acquireMode?: unknown;
    maxCharsPerItem?: unknown;
  };

  if (!Array.isArray(body.items) || body.items.length === 0) {
    res.status(400).json({ error: "items array is required." });
    return;
  }

  const acquireMode: AcquireMode =
    body.acquireMode === "http" || body.acquireMode === "browser"
      ? body.acquireMode
      : "auto";

  try {
    const bundle = await core.bundles.buildBundle({
      module: typeof body.module === "string" ? body.module : "universal",
      title: typeof body.title === "string" ? body.title : undefined,
      topic: typeof body.topic === "string" ? body.topic : undefined,
      items: body.items as BundleSourceInput[],
      fetchFullPages:
        typeof body.fetchFullPages === "boolean" ? body.fetchFullPages : true,
      acquireMode,
      maxCharsPerItem:
        typeof body.maxCharsPerItem === "number" &&
        Number.isFinite(body.maxCharsPerItem)
          ? body.maxCharsPerItem
          : undefined,
    });

    res.json({ bundle });
  } catch (error) {
    res.status(500).json({
      error:
        error instanceof Error
          ? error.message
          : "Failed to build research bundle.",
    });
  }
});

router.post("/:id/synthesize", async (req, res) => {
  const core = getBavaCore();
  const body = (req.body ?? {}) as { topic?: unknown };
  const topic = typeof body.topic === "string" ? body.topic.trim() : "";

  if (!topic) {
    res.status(400).json({ error: "topic is required." });
    return;
  }

  try {
    const bundle = await core.bundles.synthesizeBundle(req.params.id, topic);
    res.json({ bundle });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to synthesize bundle.";
    const status = message.includes("not found") ? 404 : 500;
    res.status(status).json({ error: message });
  }
});

router.delete("/:id", (req, res) => {
  const core = getBavaCore();
  const deleted = core.bundles.deleteBundle(req.params.id);
  if (!deleted) {
    res.status(404).json({ error: "Research bundle not found." });
    return;
  }
  res.json({ deleted: true });
});

export default router;
